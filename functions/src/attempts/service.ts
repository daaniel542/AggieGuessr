import {
  Timestamp,
  type DocumentData,
  type DocumentReference,
  type Firestore,
  type Transaction,
} from 'firebase-admin/firestore'
import {
  ATTEMPT_RETENTION_DAYS,
  DAILY_ROUND_COUNT,
  DAILY_ROUND_DURATION_MS,
  TIMEOUT_GRACE_MS,
  getNextPacificMidnightMs,
  getPacificDateKey,
  isValidDateKey,
  type BeginRoundResponse,
  type DailyAttemptStatus,
  type DailyDateKey,
  type DailyPoint,
  type DailyRoundResult,
  type DailySafeMedia,
  type DailyStatsRaw,
  type DailyStatsSummary,
  type DailySubmissionReason,
  type GetDailyResponse,
  type SubmitRoundResponse,
} from '../../../shared/daily.ts'
import {
  computeTotalScoreFromResults,
  scoreRoundGuess,
} from '../../../shared/scoring.ts'
import {
  CHALLENGE_COLLECTION,
  assertNoAnswerLeak,
  getRoundPrivateData,
  loadDailyChallenge,
  toRevealMedia,
  toSafeMedia,
  type StoredDailyChallenge,
} from '../challenge/index.ts'
import {
  DailyDomainError,
  assertValidPin,
  validateBeginRoundRequest,
  validateGetDailyRequest,
  validateSubmitRoundRequestShape,
} from '../platform/index.ts'
import {
  readStatsInTransaction,
  readStatsSummary,
  toStatsSummary,
  writeStatsIncrementInTransaction,
} from '../statistics/index.ts'
import {
  ATTEMPTS_SUBCOLLECTION,
  type AttemptServiceContext,
  type StoredAttemptDoc,
} from './types.ts'

const MS_PER_DAY = 86_400_000

/** Returns the Firestore document reference for `days/{day}/attempts/{uid}`. */
export function getAttemptDocRef(
  db: Firestore,
  day: DailyDateKey,
  uid: string,
): DocumentReference<DocumentData> {
  if (!isValidDateKey(day)) {
    throw new RangeError(`Expected valid Pacific date key YYYY-MM-DD, received ${String(day)}`)
  }
  if (typeof uid !== 'string' || uid.trim().length === 0) {
    throw new RangeError('Expected non-empty authenticated uid')
  }
  return db
    .collection(CHALLENGE_COLLECTION)
    .doc(day)
    .collection(ATTEMPTS_SUBCOLLECTION)
    .doc(uid)
}

function computeExpiresAtMs(resetAtMs: number): number {
  return resetAtMs + ATTEMPT_RETENTION_DAYS * MS_PER_DAY
}

function withExpiryTimestamp(
  attempt: StoredAttemptDoc,
): StoredAttemptDoc & { readonly expiresAt: Timestamp } {
  return {
    ...attempt,
    expiresAt: Timestamp.fromMillis(attempt.expiresAtMs),
  }
}

function calendarDayDiff(earlierDay: DailyDateKey, laterDay: DailyDateKey): number {
  const [y1, m1, d1] = earlierDay.split('-').map(Number)
  const [y2, m2, d2] = laterDay.split('-').map(Number)
  return (Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / MS_PER_DAY
}

function effectiveGraceCutoffMs(deadlineMs: number, resetAtMs: number): number {
  return Math.min(deadlineMs + TIMEOUT_GRACE_MS, resetAtMs)
}

function safeMediaForRound(
  challenge: StoredDailyChallenge,
  index: number,
): DailySafeMedia {
  const media = toSafeMedia(challenge, index)
  assertNoAnswerLeak(media)
  return media
}

function toStatsSummaryOrNull(raw: DailyStatsRaw | null): DailyStatsSummary | null {
  return raw ? toStatsSummary(raw) : null
}

function buildRoundResult(
  challenge: StoredDailyChallenge,
  index: number,
  guessPoint: DailyPoint | null,
  reason: DailySubmissionReason,
): DailyRoundResult {
  const roundPrivate = getRoundPrivateData(challenge, index)
  const { distanceMeters, points } = scoreRoundGuess(guessPoint, roundPrivate.startPoint)
  const media = toRevealMedia(challenge, index)

  return {
    roundId: roundPrivate.roundId,
    roundNumber: index + 1,
    label: roundPrivate.label,
    kind: roundPrivate.kind,
    startPoint: {
      lat: roundPrivate.startPoint.lat,
      lng: roundPrivate.startPoint.lng,
    },
    guessPoint: guessPoint ? { lat: guessPoint.lat, lng: guessPoint.lng } : null,
    distanceMeters,
    points,
    reason,
    ...(roundPrivate.revealNote !== undefined
      ? { revealNote: roundPrivate.revealNote }
      : {}),
    media,
  }
}

function findResultByIndex(
  attempt: StoredAttemptDoc,
  index: number,
): DailyRoundResult | null {
  const roundNumber = index + 1
  return attempt.results.find((entry) => entry.roundNumber === roundNumber) ?? null
}

function findAcceptedOperationIdForRound(
  attempt: StoredAttemptDoc,
  index: number,
): string | null {
  const roundNumber = index + 1
  for (const [operationId, result] of Object.entries(attempt.acceptedOperations)) {
    if (result.roundNumber === roundNumber) {
      return operationId
    }
  }
  return null
}

function buildGetDailyResponse(
  challenge: StoredDailyChallenge,
  day: DailyDateKey,
  nowMs: number,
  resetAtMs: number,
  attempt: StoredAttemptDoc | null,
  stats: DailyStatsSummary | null,
): GetDailyResponse {
  if (!attempt) {
    return {
      serverTimeMs: nowMs,
      day,
      resetAtMs,
      revision: challenge.revision,
      scoringVersion: challenge.scoringVersion,
      bounds: challenge.bounds,
      totalRounds: DAILY_ROUND_COUNT,
      status: 'not_started',
      currentIndex: 0,
      currentDeadlineMs: null,
      currentMedia: safeMediaForRound(challenge, 0),
      results: [],
      totalScore: 0,
      stats: null,
    }
  }

  const currentMedia =
    attempt.status === 'in_progress' &&
    attempt.currentIndex >= 0 &&
    attempt.currentIndex < DAILY_ROUND_COUNT
      ? safeMediaForRound(challenge, attempt.currentIndex)
      : null

  return {
    serverTimeMs: nowMs,
    day,
    resetAtMs,
    revision: challenge.revision,
    scoringVersion: challenge.scoringVersion,
    bounds: challenge.bounds,
    totalRounds: DAILY_ROUND_COUNT,
    status: attempt.status,
    currentIndex: attempt.currentIndex,
    currentDeadlineMs: attempt.status === 'in_progress' ? attempt.currentDeadlineMs : null,
    currentMedia,
    results: attempt.results,
    totalScore: attempt.totalScore,
    stats: attempt.status === 'completed' ? stats : null,
  }
}

async function finalizeExpiredRoundInTransaction(
  tx: Transaction,
  db: Firestore,
  challenge: StoredDailyChallenge,
  day: DailyDateKey,
  uid: string,
  nowMs: number,
  resetAtMs: number,
): Promise<{ attempt: StoredAttemptDoc | null; stats: DailyStatsSummary | null }> {
  const attemptRef = getAttemptDocRef(db, day, uid)
  const attemptSnap = await tx.get(attemptRef)
  if (!attemptSnap.exists) {
    return { attempt: null, stats: null }
  }

  const existing = attemptSnap.data() as StoredAttemptDoc

  if (existing.status === 'completed') {
    const existingStats = await readStatsInTransaction(tx, db, day)
    return { attempt: existing, stats: toStatsSummaryOrNull(existingStats) }
  }

  if (
    existing.status !== 'in_progress' ||
    existing.currentDeadlineMs === null ||
    nowMs <= effectiveGraceCutoffMs(existing.currentDeadlineMs, resetAtMs) ||
    existing.currentIndex < 0 ||
    existing.currentIndex >= DAILY_ROUND_COUNT
  ) {
    return { attempt: existing, stats: null }
  }

  const index = existing.currentIndex
  const isFinalRound = index === DAILY_ROUND_COUNT - 1

  // Firestore requires all transaction reads before any writes.
  const existingStats = isFinalRound
    ? await readStatsInTransaction(tx, db, day)
    : null

  const timeoutOpId = `auto_timeout:${day}:${index}`
  const timeoutResult = buildRoundResult(challenge, index, null, 'timeout_no_pin')
  const nextResults = [...existing.results, timeoutResult]
  const totalScore = computeTotalScoreFromResults(nextResults)
  const nextAcceptedOperations: Record<string, DailyRoundResult> = {
    ...existing.acceptedOperations,
    [timeoutOpId]: timeoutResult,
  }
  const nextStatus: DailyAttemptStatus = isFinalRound ? 'completed' : 'in_progress'
  const nextIndex = isFinalRound ? DAILY_ROUND_COUNT : index + 1

  const updatedAttempt: StoredAttemptDoc = {
    ...existing,
    status: nextStatus,
    currentIndex: nextIndex,
    currentDeadlineMs: null,
    acceptedOperations: nextAcceptedOperations,
    results: nextResults,
    totalScore,
    updatedAtMs: nowMs,
    expiresAtMs: computeExpiresAtMs(resetAtMs),
  }

  tx.set(attemptRef, withExpiryTimestamp(updatedAttempt))

  const stats = isFinalRound
    ? writeStatsIncrementInTransaction(tx, db, day, existingStats, totalScore, nowMs)
    : null

  return { attempt: updatedAttempt, stats }
}

/**
 * Returns the authenticated caller's current daily challenge state without
 * creating an attempt or consuming a guess. If an active round is strictly past
 * its deadline + grace period on the same day, it is finalized as a missed round
 * inside a transaction so refreshing advances cleanly.
 */
export async function handleGetDaily(
  ctx: AttemptServiceContext,
  rawInput: unknown,
): Promise<GetDailyResponse> {
  const input = validateGetDailyRequest(rawInput)

  const { db, uid, nowMs, projectId } = ctx
  const day = getPacificDateKey(nowMs)
  const resetAtMs = getNextPacificMidnightMs(nowMs)

  if (input.day !== undefined && input.day !== day) {
    throw new DailyDomainError(
      'stale_day',
      'The daily challenge has rolled over to a new day.',
      { serverTimeMs: nowMs, day, resetAtMs, retryable: false },
    )
  }

  const challenge = await loadDailyChallenge(db, day, { nowMs, projectId })
  if (!challenge) {
    throw new DailyDomainError(
      'challenge_missing',
      'Today’s daily challenge is not available yet.',
      { serverTimeMs: nowMs, day, resetAtMs, retryable: true },
    )
  }

  const attemptRef = getAttemptDocRef(db, day, uid)
  const attemptSnap = await attemptRef.get()
  if (!attemptSnap.exists) {
    return buildGetDailyResponse(challenge, day, nowMs, resetAtMs, null, null)
  }

  const attempt = attemptSnap.data() as StoredAttemptDoc

  if (attempt.status === 'completed') {
    const stats = await readStatsSummary(db, day)
    return buildGetDailyResponse(challenge, day, nowMs, resetAtMs, attempt, stats)
  }

  if (
    attempt.status === 'in_progress' &&
    attempt.currentDeadlineMs !== null &&
    nowMs > effectiveGraceCutoffMs(attempt.currentDeadlineMs, resetAtMs)
  ) {
    const reconciled = await db.runTransaction((tx) =>
      finalizeExpiredRoundInTransaction(tx, db, challenge, day, uid, nowMs, resetAtMs),
    )
    return buildGetDailyResponse(
      challenge,
      day,
      nowMs,
      resetAtMs,
      reconciled.attempt,
      reconciled.stats,
    )
  }

  return buildGetDailyResponse(challenge, day, nowMs, resetAtMs, attempt, null)
}

/**
 * Starts (or idempotently resumes) the active round for today's challenge and
 * returns the authoritative deadline and answer-free media for that round only.
 */
export async function handleBeginRound(
  ctx: AttemptServiceContext,
  rawInput: unknown,
): Promise<BeginRoundResponse> {
  const input = validateBeginRoundRequest(rawInput)

  const { db, uid, nowMs, projectId } = ctx
  const serverDay = getPacificDateKey(nowMs)
  const resetAtMs = getNextPacificMidnightMs(nowMs)

  if (input.day !== serverDay) {
    throw new DailyDomainError(
      'stale_day',
      'The daily challenge has rolled over to a new day.',
      { serverTimeMs: nowMs, day: serverDay, resetAtMs, retryable: false },
    )
  }

  const challenge = await loadDailyChallenge(db, serverDay, { nowMs, projectId })
  if (!challenge) {
    throw new DailyDomainError(
      'challenge_missing',
      'Today’s daily challenge is not available yet.',
      { serverTimeMs: nowMs, day: serverDay, resetAtMs, retryable: true },
    )
  }

  if (input.revision !== challenge.revision) {
    throw new DailyDomainError(
      'stale_revision',
      'The daily challenge revision has changed.',
      { serverTimeMs: nowMs, day: serverDay, resetAtMs, retryable: false },
    )
  }

  const attemptRef = getAttemptDocRef(db, serverDay, uid)

  return db.runTransaction(async (tx) => {
    const attemptSnap = await tx.get(attemptRef)

    if (!attemptSnap.exists) {
      if (nowMs >= resetAtMs) {
        throw new DailyDomainError(
          'attempt_expired',
          'Today’s daily challenge has ended.',
          { serverTimeMs: nowMs, day: serverDay, resetAtMs, retryable: false },
        )
      }
      if (input.index !== 0) {
        throw new DailyDomainError(
          'round_out_of_order',
          `Cannot start round ${input.index} before round 0.`,
          { serverTimeMs: nowMs, day: serverDay, resetAtMs, retryable: false },
        )
      }

      const deadlineMs = Math.min(nowMs + DAILY_ROUND_DURATION_MS, resetAtMs)
      const created: StoredAttemptDoc = {
        day: serverDay,
        uid,
        revision: challenge.revision,
        scoringVersion: challenge.scoringVersion,
        status: 'in_progress',
        currentIndex: 0,
        currentDeadlineMs: deadlineMs,
        roundDeadlines: { '0': deadlineMs },
        acceptedOperations: {},
        results: [],
        totalScore: 0,
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
        expiresAtMs: computeExpiresAtMs(resetAtMs),
      }
      tx.set(attemptRef, withExpiryTimestamp(created))

      return {
        serverTimeMs: nowMs,
        day: serverDay,
        resetAtMs,
        revision: challenge.revision,
        status: created.status,
        index: 0,
        deadlineMs,
        media: safeMediaForRound(challenge, 0),
        results: created.results,
        totalScore: created.totalScore,
        stats: null,
      }
    }

    const existing = attemptSnap.data() as StoredAttemptDoc

    if (existing.status === 'completed') {
      throw new DailyDomainError(
        'attempt_completed',
        'Today’s daily challenge attempt is already completed.',
        { serverTimeMs: nowMs, day: serverDay, resetAtMs, retryable: false },
      )
    }

    if (existing.status === 'expired' || nowMs >= resetAtMs || nowMs >= existing.expiresAtMs) {
      throw new DailyDomainError(
        'attempt_expired',
        'This daily attempt has expired.',
        { serverTimeMs: nowMs, day: serverDay, resetAtMs, retryable: false },
      )
    }

    if (existing.revision !== challenge.revision) {
      throw new DailyDomainError(
        'stale_revision',
        'The attempt revision does not match the current challenge.',
        { serverTimeMs: nowMs, day: serverDay, resetAtMs, retryable: false },
      )
    }

    const indexKey = String(input.index)
    const existingDeadline = existing.roundDeadlines[indexKey]

    if (input.index !== existing.currentIndex) {
      throw new DailyDomainError(
        'round_out_of_order',
        `Expected round index ${existing.currentIndex}, received ${input.index}.`,
        { serverTimeMs: nowMs, day: serverDay, resetAtMs, retryable: false },
      )
    }

    if (existingDeadline !== undefined) {
      return {
        serverTimeMs: nowMs,
        day: serverDay,
        resetAtMs,
        revision: challenge.revision,
        status: existing.status,
        index: input.index,
        deadlineMs: existingDeadline,
        media: safeMediaForRound(challenge, input.index),
        results: existing.results,
        totalScore: existing.totalScore,
        stats: null,
      }
    }

    const deadlineMs = Math.min(nowMs + DAILY_ROUND_DURATION_MS, resetAtMs)
    const updated: StoredAttemptDoc = {
      ...existing,
      status: 'in_progress',
      currentDeadlineMs: deadlineMs,
      roundDeadlines: {
        ...existing.roundDeadlines,
        [indexKey]: deadlineMs,
      },
      updatedAtMs: nowMs,
      expiresAtMs: computeExpiresAtMs(resetAtMs),
    }
    tx.set(attemptRef, withExpiryTimestamp(updated))

    return {
      serverTimeMs: nowMs,
      day: serverDay,
      resetAtMs,
      revision: challenge.revision,
      status: updated.status,
      index: input.index,
      deadlineMs,
      media: safeMediaForRound(challenge, input.index),
      results: updated.results,
      totalScore: updated.totalScore,
      stats: null,
    }
  })
}

/**
 * Accepts a single idempotent guess (or timeout) for the active round, enforces
 * deadlines and playable bounds on the server, and atomically completes the
 * attempt together with the daily aggregate statistics document on round 5.
 */
export async function handleSubmitRound(
  ctx: AttemptServiceContext,
  rawInput: unknown,
): Promise<SubmitRoundResponse> {
  const shape = validateSubmitRoundRequestShape(rawInput)

  const { db, uid, nowMs, projectId } = ctx
  const serverDay = getPacificDateKey(nowMs)
  const resetAtMs = getNextPacificMidnightMs(nowMs)

  // Post-midnight receipt rule: only allow replaying an already-accepted
  // operation from yesterday (the immediately preceding calendar day) without
  // mutating any attempt or statistics document. Reject future dates and older
  // past dates immediately without touching Firestore.
  if (shape.day !== serverDay) {
    if (calendarDayDiff(shape.day, serverDay) === 1) {
      const attemptSnap = await getAttemptDocRef(db, shape.day, uid).get()
      if (attemptSnap.exists) {
        const existing = attemptSnap.data() as StoredAttemptDoc
        const receipt = existing.acceptedOperations[shape.operationId]
        if (receipt !== undefined) {
          if (shape.revision !== existing.revision) {
            throw new DailyDomainError(
              'stale_revision',
              'The submitted revision does not match the stored attempt.',
              { serverTimeMs: nowMs, day: shape.day, resetAtMs, retryable: false },
            )
          }
          const stats =
            existing.status === 'completed'
              ? await readStatsSummary(db, shape.day)
              : null
          return {
            serverTimeMs: nowMs,
            day: shape.day,
            resetAtMs,
            revision: existing.revision,
            status: existing.status,
            acceptedOperationId: shape.operationId,
            idempotentReplay: true,
            conflict: false,
            result: receipt,
            results: existing.results,
            nextIndex: existing.currentIndex,
            nextMedia: null,
            totalScore: existing.totalScore,
            stats,
          }
        }
      }
    }

    throw new DailyDomainError(
      'stale_day',
      'The daily challenge has rolled over to a new day.',
      { serverTimeMs: nowMs, day: serverDay, resetAtMs, retryable: false },
    )
  }

  const challenge = await loadDailyChallenge(db, serverDay, { nowMs, projectId })
  if (!challenge) {
    throw new DailyDomainError(
      'challenge_missing',
      'Today’s daily challenge is not available yet.',
      { serverTimeMs: nowMs, day: serverDay, resetAtMs, retryable: true },
    )
  }

  if (shape.revision !== challenge.revision) {
    throw new DailyDomainError(
      'stale_revision',
      'The daily challenge revision has changed.',
      { serverTimeMs: nowMs, day: serverDay, resetAtMs, retryable: false },
    )
  }

  const validatedPin = assertValidPin(shape.pin, challenge.bounds)
  const attemptRef = getAttemptDocRef(db, serverDay, uid)

  return db.runTransaction(async (tx) => {
    const attemptSnap = await tx.get(attemptRef)
    if (!attemptSnap.exists) {
      throw new DailyDomainError(
        'round_out_of_order',
        'No active attempt found. Start the round before submitting a guess.',
        { serverTimeMs: nowMs, day: serverDay, resetAtMs, retryable: false },
      )
    }

    const existing = attemptSnap.data() as StoredAttemptDoc

    // Idempotent replay: return the stored receipt without modifying state or stats.
    const existingReceipt = existing.acceptedOperations[shape.operationId]
    if (existingReceipt !== undefined) {
      const stats =
        existing.status === 'completed'
          ? toStatsSummaryOrNull(await readStatsInTransaction(tx, db, serverDay))
          : null
      const nextMedia =
        existing.status === 'in_progress' &&
        existing.currentIndex >= 0 &&
        existing.currentIndex < DAILY_ROUND_COUNT
          ? safeMediaForRound(challenge, existing.currentIndex)
          : null

      return {
        serverTimeMs: nowMs,
        day: serverDay,
        resetAtMs,
        revision: challenge.revision,
        status: existing.status,
        acceptedOperationId: shape.operationId,
        idempotentReplay: true,
        conflict: false,
        result: existingReceipt,
        results: existing.results,
        nextIndex: existing.currentIndex,
        nextMedia,
        totalScore: existing.totalScore,
        stats,
      }
    }

    // Conflict: round was already accepted or attempt is already completed.
    if (shape.index < existing.currentIndex || existing.status === 'completed') {
      const stats =
        existing.status === 'completed'
          ? toStatsSummaryOrNull(await readStatsInTransaction(tx, db, serverDay))
          : null
      const acceptedResult = findResultByIndex(existing, shape.index)
      const acceptedOperationId =
        findAcceptedOperationIdForRound(existing, shape.index) ?? shape.operationId
      const nextMedia =
        existing.status === 'in_progress' &&
        existing.currentIndex >= 0 &&
        existing.currentIndex < DAILY_ROUND_COUNT
          ? safeMediaForRound(challenge, existing.currentIndex)
          : null

      return {
        serverTimeMs: nowMs,
        day: serverDay,
        resetAtMs,
        revision: challenge.revision,
        status: existing.status,
        acceptedOperationId,
        idempotentReplay: false,
        conflict: true,
        result: acceptedResult,
        results: existing.results,
        nextIndex: existing.currentIndex,
        nextMedia,
        totalScore: existing.totalScore,
        stats,
      }
    }

    if (existing.status === 'expired') {
      throw new DailyDomainError(
        'attempt_expired',
        'This daily attempt has expired.',
        { serverTimeMs: nowMs, day: serverDay, resetAtMs, retryable: false },
      )
    }

    if (existing.revision !== challenge.revision) {
      throw new DailyDomainError(
        'stale_revision',
        'The attempt revision does not match the current challenge.',
        { serverTimeMs: nowMs, day: serverDay, resetAtMs, retryable: false },
      )
    }

    const indexKey = String(shape.index)
    const deadlineMs = existing.roundDeadlines[indexKey]
    if (shape.index !== existing.currentIndex || deadlineMs === undefined) {
      throw new DailyDomainError(
        'round_out_of_order',
        `Round ${shape.index} is not active or has not been started.`,
        { serverTimeMs: nowMs, day: serverDay, resetAtMs, retryable: false },
      )
    }

    const isFinalRound = shape.index === DAILY_ROUND_COUNT - 1

    // Firestore requires all transaction reads before any writes.
    const existingStats = isFinalRound
      ? await readStatsInTransaction(tx, db, serverDay)
      : null

    const graceCutoffMs = effectiveGraceCutoffMs(deadlineMs, resetAtMs)
    let effectivePin: DailyPoint | null
    let reason: DailySubmissionReason

    if (nowMs > graceCutoffMs) {
      effectivePin = null
      reason = 'timeout_no_pin'
    } else if (validatedPin === null) {
      effectivePin = null
      reason = 'timeout_no_pin'
    } else if (nowMs > deadlineMs) {
      effectivePin = validatedPin
      reason = 'timeout_with_pin'
    } else {
      effectivePin = validatedPin
      reason = 'manual'
    }

    const result = buildRoundResult(challenge, shape.index, effectivePin, reason)
    const nextResults = [...existing.results, result]
    const totalScore = computeTotalScoreFromResults(nextResults)
    const nextAcceptedOperations: Record<string, DailyRoundResult> = {
      ...existing.acceptedOperations,
      [shape.operationId]: result,
    }
    const nextIndex = isFinalRound ? DAILY_ROUND_COUNT : shape.index + 1
    const nextStatus: DailyAttemptStatus = isFinalRound ? 'completed' : 'in_progress'

    const updatedAttempt: StoredAttemptDoc = {
      ...existing,
      status: nextStatus,
      currentIndex: nextIndex,
      currentDeadlineMs: null,
      acceptedOperations: nextAcceptedOperations,
      results: nextResults,
      totalScore,
      updatedAtMs: nowMs,
      expiresAtMs: computeExpiresAtMs(resetAtMs),
    }

    tx.set(attemptRef, withExpiryTimestamp(updatedAttempt))

    const stats = isFinalRound
      ? writeStatsIncrementInTransaction(tx, db, serverDay, existingStats, totalScore, nowMs)
      : null

    const nextMedia = isFinalRound ? null : safeMediaForRound(challenge, nextIndex)

    return {
      serverTimeMs: nowMs,
      day: serverDay,
      resetAtMs,
      revision: challenge.revision,
      status: nextStatus,
      acceptedOperationId: shape.operationId,
      idempotentReplay: false,
      conflict: false,
      result,
      results: nextResults,
      nextIndex,
      nextMedia,
      totalScore,
      stats,
    }
  })
}
