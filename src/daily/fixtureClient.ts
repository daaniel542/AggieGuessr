import {
  DAILY_ROUND_COUNT,
  DAILY_ROUND_DURATION_MS,
  DAILY_SCORING_VERSION,
  getNextPacificMidnightMs,
  getPacificDateKey,
  isDailyPointInBounds,
  isValidOperationId,
  TIMEOUT_GRACE_MS,
  type BeginRoundRequest,
  type BeginRoundResponse,
  type DailyAttemptStatus,
  type DailyDateKey,
  type DailyPoint,
  type DailyRoundResult,
  type DailySafeAsset,
  type DailySafeMedia,
  type DailySafeRound,
  type DailySubmissionReason,
  type GetDailyResponse,
  type SubmitRoundRequest,
  type SubmitRoundResponse,
} from '../../shared/daily'
import {
  computeTotalScoreFromResults,
  haversineDistanceMeters,
  scoreRoundGuess,
} from '../../shared/scoring'
import { getRoundStartPoint, type Catalog, type Round } from '../contracts'
import { fixtureStateKey, getSafeLocalStorage, type StorageLike } from './cache'
import {
  DailyClientError,
  type DailyClient,
  type DailyIdentity,
  type GetDailyOptions,
} from './types'

const FIXTURE_UID_KEY = 'aggieguessr:daily:v1:fixture-uid'
const DEFAULT_FIXTURE_PROJECT_ID = 'fixture-local'

interface StoredFixtureAttempt {
  readonly day: DailyDateKey
  readonly revision: string
  readonly roundIds: readonly string[]
  status: DailyAttemptStatus
  currentIndex: number
  currentDeadlineMs: number | null
  deadlinesByIndex: Record<number, number>
  results: DailyRoundResult[]
  acceptedOps: Record<string, { index: number; result: DailyRoundResult }>
  resetAtMs: number
}

function fnv1a32(input: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 0x1_0000_0000
  }
}

/**
 * Selects a deterministic daily round order solely from the Pacific date key
 * and catalog revision. Everyone on the same day gets the exact same sequence.
 */
export function selectDeterministicFixtureOrder(
  rounds: readonly Round[],
  day: DailyDateKey,
  revision: string,
  maxRounds: number = DAILY_ROUND_COUNT,
): string[] {
  if (rounds.length === 0) {
    throw new Error('Fixture catalog must contain at least 1 round')
  }
  const sortedIds = [...rounds].map((r) => r.id).sort()
  if (sortedIds.length === 1) {
    return sortedIds
  }
  const rng = mulberry32(fnv1a32(`${revision}:${day}`))
  const pool = [...sortedIds]
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = pool[i]!
    pool[i] = pool[j]!
    pool[j] = tmp
  }
  return pool.slice(0, Math.min(maxRounds, pool.length))
}

function buildSafeMedia(
  catalog: Catalog,
  round: Round,
  roundNumber: number,
): DailySafeMedia {
  const assets: Record<string, DailySafeAsset> = {}
  const pickAsset = (id: string) => {
    const asset = catalog.assets[id]
    if (asset) {
      assets[id] = {
        id: asset.id,
        url: asset.url,
        kind: asset.kind,
        width: asset.width,
        height: asset.height,
        alt: asset.alt,
        credit: asset.credit,
      }
    }
  }

  let safeRound: DailySafeRound
  if (round.kind === 'photo') {
    pickAsset(round.assetId)
    safeRound = {
      kind: 'photo',
      id: round.id,
      assetId: round.assetId,
    }
  } else {
    pickAsset(round.fallbackAssetId)
    for (const node of round.nodes) {
      pickAsset(node.sphereAssetId)
    }
    safeRound = {
      kind: 'walk',
      id: round.id,
      startNodeId: round.startNodeId,
      initialYaw: round.initialYaw,
      initialPitch: round.initialPitch,
      fallbackAssetId: round.fallbackAssetId,
      nodes: round.nodes.map((node) => ({
        id: node.id,
        sphereAssetId: node.sphereAssetId,
        links: node.links.map((link) => ({ ...link })),
      })),
    }
  }

  return {
    roundId: round.id,
    roundNumber,
    round: safeRound,
    assets,
  }
}

export interface FixtureDailyClientOptions {
  readonly projectId?: string
  readonly uid?: string
  readonly storage?: StorageLike | null
  readonly nowFn?: () => number
  readonly distanceMeters?: (a: DailyPoint, b: DailyPoint) => number
}

function resolveFixtureUid(storage: StorageLike | null, override?: string): string {
  if (override) return override
  if (!storage) return 'fixture-local-uid'
  try {
    const existing = storage.getItem(FIXTURE_UID_KEY)
    if (existing) return existing
    const created = `fixture_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
    storage.setItem(FIXTURE_UID_KEY, created)
    return created
  } catch {
    return 'fixture-local-uid'
  }
}

export function createFixtureDailyClient(
  catalog: Catalog,
  options: FixtureDailyClientOptions = {},
): DailyClient {
  const projectId = options.projectId ?? DEFAULT_FIXTURE_PROJECT_ID
  const storage = options.storage !== undefined ? options.storage : getSafeLocalStorage()
  const nowFn = options.nowFn ?? Date.now
  const distanceMeters = options.distanceMeters ?? haversineDistanceMeters
  const uid = resolveFixtureUid(storage, options.uid)
  const revision = `${catalog.revision}`

  const roundsById = new Map<string, Round>()
  for (const round of catalog.rounds) {
    roundsById.set(round.id, round)
  }

  const memoryFallback = new Map<string, StoredFixtureAttempt>()

  function readAttempt(day: DailyDateKey, resetAtMs: number): StoredFixtureAttempt {
    const key = fixtureStateKey(projectId, uid, day)
    let stored: StoredFixtureAttempt | null = null
    if (storage) {
      try {
        const raw = storage.getItem(key)
        if (raw) stored = JSON.parse(raw) as StoredFixtureAttempt
      } catch {
        stored = null
      }
    } else {
      stored = memoryFallback.get(key) ?? null
    }
    if (stored && stored.day === day && stored.revision === revision) {
      return stored
    }
    return {
      day,
      revision,
      roundIds: selectDeterministicFixtureOrder(catalog.rounds, day, revision),
      status: 'not_started',
      currentIndex: 0,
      currentDeadlineMs: null,
      deadlinesByIndex: {},
      results: [],
      acceptedOps: {},
      resetAtMs,
    }
  }

  function writeAttempt(attempt: StoredFixtureAttempt): void {
    const key = fixtureStateKey(projectId, uid, attempt.day)
    if (storage) {
      try {
        storage.setItem(key, JSON.stringify(attempt))
        return
      } catch {
        // Fall through to memory map.
      }
    }
    memoryFallback.set(key, attempt)
  }

  function finalizeExpiredRoundsIfNeeded(attempt: StoredFixtureAttempt, nowMs: number): boolean {
    let changed = false
    if (attempt.status === 'in_progress' && nowMs >= attempt.resetAtMs) {
      attempt.status = 'expired'
      attempt.currentDeadlineMs = null
      return true
    }
    if (
      attempt.status === 'in_progress' &&
      attempt.currentDeadlineMs !== null &&
      nowMs > Math.min(attempt.currentDeadlineMs + TIMEOUT_GRACE_MS, attempt.resetAtMs)
    ) {
      const roundId = attempt.roundIds[attempt.currentIndex]
      const round = roundId ? roundsById.get(roundId) : undefined
      if (round) {
        const startPoint = getRoundStartPoint(round)
        const result: DailyRoundResult = {
          roundId: round.id,
          roundNumber: attempt.currentIndex + 1,
          label: round.label,
          kind: round.kind,
          startPoint,
          guessPoint: null,
          distanceMeters: null,
          points: 0,
          reason: 'timeout_no_pin',
          ...(round.revealNote !== undefined ? { revealNote: round.revealNote } : {}),
          media: buildSafeMedia(catalog, round, attempt.currentIndex + 1),
        }
        attempt.results = [...attempt.results, result]
        attempt.currentDeadlineMs = null
        if (attempt.results.length >= attempt.roundIds.length) {
          attempt.status = 'completed'
          attempt.currentIndex = attempt.roundIds.length
        } else {
          attempt.currentIndex += 1
        }
        changed = true
      }
    }
    return changed
  }

  function mediaForIndex(attempt: StoredFixtureAttempt, index: number): DailySafeMedia | null {
    const roundId = attempt.roundIds[index]
    const round = roundId ? roundsById.get(roundId) : undefined
    return round ? buildSafeMedia(catalog, round, index + 1) : null
  }

  return {
    mode: 'fixture',
    projectId,

    async getIdentity(): Promise<DailyIdentity> {
      return { projectId, uid }
    },

    async getDaily(opts: GetDailyOptions = {}): Promise<GetDailyResponse> {
      const nowMs = nowFn()
      const today = getPacificDateKey(nowMs)
      const day = opts.day ?? today
      if (day !== today) {
        throw new DailyClientError(
          'stale_day',
          'That daily challenge has ended. Load today’s challenge.',
          {
            retryable: false,
            details: {
              code: 'stale_day',
              message: 'Requested day does not match current Pacific day.',
              serverTimeMs: nowMs,
              day: today,
              resetAtMs: getNextPacificMidnightMs(nowMs),
            },
          },
        )
      }
      const resetAtMs = getNextPacificMidnightMs(nowMs)
      const attempt = readAttempt(today, resetAtMs)
      if (finalizeExpiredRoundsIfNeeded(attempt, nowMs)) {
        writeAttempt(attempt)
      }
      const showMedia =
        attempt.status === 'not_started' || attempt.status === 'in_progress'
      return {
        serverTimeMs: nowMs,
        day: today,
        resetAtMs,
        revision,
        scoringVersion: DAILY_SCORING_VERSION,
        bounds: catalog.bounds,
        totalRounds: attempt.roundIds.length,
        status: attempt.status,
        currentIndex: attempt.currentIndex,
        currentDeadlineMs: attempt.currentDeadlineMs,
        currentMedia: showMedia ? mediaForIndex(attempt, attempt.currentIndex) : null,
        results: attempt.results,
        totalScore: computeTotalScoreFromResults(attempt.results),
        stats: null,
      }
    },

    async beginRound(request: BeginRoundRequest): Promise<BeginRoundResponse> {
      const nowMs = nowFn()
      const today = getPacificDateKey(nowMs)
      const resetAtMs = getNextPacificMidnightMs(nowMs)
      if (request.day !== today) {
        throw new DailyClientError('stale_day', 'Daily challenge has rolled over.', {
          retryable: false,
          details: {
            code: 'stale_day',
            message: 'Daily challenge has rolled over.',
            serverTimeMs: nowMs,
            day: today,
            resetAtMs,
          },
        })
      }
      if (request.revision !== revision) {
        throw new DailyClientError('stale_revision', 'Challenge revision is outdated.', {
          retryable: false,
        })
      }
      const attempt = readAttempt(today, resetAtMs)
      if (attempt.status === 'completed') {
        throw new DailyClientError(
          'attempt_completed',
          'Today’s daily challenge is already completed.',
          { retryable: false },
        )
      }
      if (attempt.status === 'expired' || nowMs >= attempt.resetAtMs) {
        if (attempt.status !== 'expired') {
          attempt.status = 'expired'
          attempt.currentDeadlineMs = null
          writeAttempt(attempt)
        }
        throw new DailyClientError(
          'attempt_expired',
          'This daily challenge expired at midnight Pacific.',
          { retryable: false },
        )
      }
      if (request.index !== attempt.currentIndex) {
        throw new DailyClientError(
          'round_out_of_order',
          `Expected round ${attempt.currentIndex + 1}, received ${request.index + 1}.`,
          { retryable: false },
        )
      }
      if (attempt.status === 'not_started') {
        attempt.status = 'in_progress'
      }
      if (attempt.deadlinesByIndex[request.index] === undefined) {
        const deadlineMs = Math.min(nowMs + DAILY_ROUND_DURATION_MS, resetAtMs)
        attempt.deadlinesByIndex[request.index] = deadlineMs
      }
      attempt.currentDeadlineMs = attempt.deadlinesByIndex[request.index] ?? null
      writeAttempt(attempt)
      return {
        serverTimeMs: nowMs,
        day: today,
        resetAtMs,
        revision,
        status: attempt.status,
        index: attempt.currentIndex,
        deadlineMs: attempt.currentDeadlineMs,
        media: mediaForIndex(attempt, attempt.currentIndex),
        results: attempt.results,
        totalScore: computeTotalScoreFromResults(attempt.results),
        stats: null,
      }
    },

    async submitRound(request: SubmitRoundRequest): Promise<SubmitRoundResponse> {
      if (!isValidOperationId(request.operationId)) {
        throw new DailyClientError('invalid_argument', 'Invalid operation ID.', {
          retryable: false,
        })
      }
      const nowMs = nowFn()
      const today = getPacificDateKey(nowMs)
      const resetAtMs = getNextPacificMidnightMs(nowMs)
      const requestedAttempt = readAttempt(request.day, resetAtMs)

      // Allow idempotent replay of an already accepted final operation even after midnight.
      const existingOp = requestedAttempt.acceptedOps[request.operationId]
      if (existingOp) {
        const nextIndex = requestedAttempt.currentIndex
        return {
          serverTimeMs: nowMs,
          day: requestedAttempt.day,
          resetAtMs: requestedAttempt.resetAtMs,
          revision: requestedAttempt.revision,
          status: requestedAttempt.status,
          acceptedOperationId: request.operationId,
          idempotentReplay: true,
          conflict: false,
          result: existingOp.result,
          results: requestedAttempt.results,
          nextIndex,
          nextMedia:
            requestedAttempt.status === 'in_progress'
              ? mediaForIndex(requestedAttempt, nextIndex)
              : null,
          totalScore: computeTotalScoreFromResults(requestedAttempt.results),
          stats: null,
        }
      }

      if (request.day !== today) {
        throw new DailyClientError('stale_day', 'Daily challenge has rolled over.', {
          retryable: false,
          details: {
            code: 'stale_day',
            message: 'Daily challenge has rolled over.',
            serverTimeMs: nowMs,
            day: today,
            resetAtMs,
          },
        })
      }
      if (request.revision !== revision) {
        throw new DailyClientError('stale_revision', 'Challenge revision is outdated.', {
          retryable: false,
        })
      }
      if (request.pin !== null && !isDailyPointInBounds(request.pin, catalog.bounds)) {
        throw new DailyClientError(
          'invalid_argument',
          'Guess pin must be finite and within campus bounds.',
          { retryable: false },
        )
      }

      const attempt = requestedAttempt
      if (attempt.status === 'expired' || nowMs >= attempt.resetAtMs) {
        attempt.status = 'expired'
        attempt.currentDeadlineMs = null
        writeAttempt(attempt)
        throw new DailyClientError(
          'attempt_expired',
          'This daily challenge expired at midnight Pacific.',
          { retryable: false },
        )
      }

      // Conflicting duplicate submission for a round already accepted.
      if (request.index < attempt.results.length) {
        const accepted = attempt.results[request.index] ?? null
        return {
          serverTimeMs: nowMs,
          day: today,
          resetAtMs,
          revision,
          status: attempt.status,
          acceptedOperationId: request.operationId,
          idempotentReplay: false,
          conflict: true,
          result: accepted,
          results: attempt.results,
          nextIndex: attempt.currentIndex,
          nextMedia:
            attempt.status === 'in_progress'
              ? mediaForIndex(attempt, attempt.currentIndex)
              : null,
          totalScore: computeTotalScoreFromResults(attempt.results),
          stats: null,
        }
      }

      if (request.index !== attempt.currentIndex) {
        throw new DailyClientError(
          'round_out_of_order',
          `Expected round ${attempt.currentIndex + 1}, received ${request.index + 1}.`,
          { retryable: false },
        )
      }

      const roundId = attempt.roundIds[request.index]
      const round = roundId ? roundsById.get(roundId) : undefined
      if (!round) {
        throw new DailyClientError('challenge_missing', 'Round data is unavailable.', {
          retryable: false,
        })
      }

      const deadlineMs = attempt.deadlinesByIndex[request.index]
      if (deadlineMs === undefined) {
        throw new DailyClientError(
          'round_out_of_order',
          `Round ${request.index + 1} has not been started yet.`,
          { retryable: false },
        )
      }
      const isTimeout = nowMs >= deadlineMs
      const isPastGrace = nowMs > Math.min(deadlineMs + TIMEOUT_GRACE_MS, resetAtMs)

      const effectivePin: DailyPoint | null = isPastGrace ? null : request.pin
      const reason: DailySubmissionReason =
        effectivePin === null
          ? 'timeout_no_pin'
          : isTimeout
            ? 'timeout_with_pin'
            : 'manual'

      const startPoint = getRoundStartPoint(round)
      const scored = scoreRoundGuess(effectivePin, startPoint, distanceMeters)
      const result: DailyRoundResult = {
        roundId: round.id,
        roundNumber: request.index + 1,
        label: round.label,
        kind: round.kind,
        startPoint,
        guessPoint: effectivePin,
        distanceMeters: scored.distanceMeters,
        points: scored.points,
        reason,
        ...(round.revealNote !== undefined ? { revealNote: round.revealNote } : {}),
        media: buildSafeMedia(catalog, round, request.index + 1),
      }

      attempt.acceptedOps[request.operationId] = { index: request.index, result }
      attempt.results = [...attempt.results, result]
      attempt.currentDeadlineMs = null

      if (attempt.results.length >= attempt.roundIds.length) {
        attempt.status = 'completed'
        attempt.currentIndex = attempt.roundIds.length
      } else {
        attempt.status = 'in_progress'
        attempt.currentIndex = request.index + 1
      }
      writeAttempt(attempt)

      return {
        serverTimeMs: nowMs,
        day: today,
        resetAtMs,
        revision,
        status: attempt.status,
        acceptedOperationId: request.operationId,
        idempotentReplay: false,
        conflict: false,
        result,
        results: attempt.results,
        nextIndex: attempt.currentIndex,
        nextMedia:
          attempt.status === 'in_progress'
            ? mediaForIndex(attempt, attempt.currentIndex)
            : null,
        totalScore: computeTotalScoreFromResults(attempt.results),
        stats: null,
      }
    },
  }
}
