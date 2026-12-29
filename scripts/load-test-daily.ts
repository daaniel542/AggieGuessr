import {
  DAILY_ROUND_COUNT,
  DAILY_SCORING_VERSION,
  DEFAULT_DAILY_BOUNDS,
  getPacificMidnightMs,
  type DailyDateKey,
  type DailyPoint,
  type DailySafeAsset,
} from '../shared/daily.ts'
import {
  handleBeginRound,
  handleGetDaily,
  handleSubmitRound,
} from '../functions/src/attempts/service.ts'

type LoadTestFirestore = Parameters<typeof handleGetDaily>[0]['db']
import {
  CHALLENGE_COLLECTION,
  clearChallengeCacheForTests,
  type StoredDailyChallenge,
  type StoredRoundRecord,
} from '../functions/src/challenge/index.ts'
import {
  readStatsSummary,
  recomputeStatsFromScores,
} from '../functions/src/statistics/index.ts'

const PROJECT_ID = 'demo-aggieguessr-loadtest'
const TEST_DAY: DailyDateKey = '2026-06-15'
const TEST_REVISION = 'rev-load-2026-06-15-v1'
const DAY_START_MS = getPacificMidnightMs(2026, 6, 15)
const NOON_MS = DAY_START_MS + 12 * 3_600_000

const ROUND_POINTS: readonly DailyPoint[] = [
  { lat: 38.5382, lng: -121.7617 },
  { lat: 38.5396, lng: -121.7497 },
  { lat: 38.5356, lng: -121.7545 },
  { lat: 38.5419, lng: -121.7582 },
  { lat: 38.5335, lng: -121.7478 },
]

function parsePlayersArg(argv: readonly string[]): number {
  const index = argv.indexOf('--players')
  if (index === -1) return 100
  const raw = Number(argv[index + 1])
  if (!Number.isInteger(raw) || raw < 1 || raw > 10_000) {
    throw new RangeError(`Expected integer --players in 1..10000, received "${argv[index + 1]}"`)
  }
  return raw
}

function makeChallenge(): StoredDailyChallenge {
  const assets: Record<string, DailySafeAsset> = {}
  const rounds: StoredRoundRecord[] = []
  const roundIds: string[] = []

  for (let i = 0; i < DAILY_ROUND_COUNT; i += 1) {
    const id = `asset-${i}`
    assets[id] = {
      id,
      url: `/media/v1/load-${i}.jpg`,
      kind: 'photo',
      width: 1600,
      height: 1200,
      alt: `Campus scene ${i + 1}`,
      credit: {
        sourceUrl: `https://example.edu/load-${i}`,
        creator: 'AggieGuessr',
        license: 'CC BY 4.0',
        licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
        edits: 'Resized',
        verifiedAt: '2026-06-01',
      },
    }
    const roundId = `round-${i}`
    roundIds.push(roundId)
    rounds.push({
      roundId,
      kind: 'photo',
      label: `Load Location ${i + 1}`,
      startPoint: ROUND_POINTS[i],
      safeRound: { kind: 'photo', id: roundId, assetId: id },
    })
  }

  return {
    day: TEST_DAY,
    revision: TEST_REVISION,
    scoringVersion: DAILY_SCORING_VERSION,
    bounds: DEFAULT_DAILY_BOUNDS,
    roundIds,
    rounds,
    assets,
    createdAtMs: DAY_START_MS - 3_600_000,
    publishedBy: 'load-test',
  }
}

interface Entry {
  data: unknown
  version: number
}

interface FakeDocRef {
  readonly path: string
  collection(name: string): FakeCollectionRef
  get(): Promise<{ exists: boolean; data(): unknown }>
}

interface FakeCollectionRef {
  readonly path: string
  doc(id: string): FakeDocRef
}

function createMeteredFirestore() {
  const store = new Map<string, Entry>()
  const metrics = {
    reads: 0,
    writes: 0,
    transactions: 0,
    retries: 0,
    challengeDocReads: 0,
    statsDocReads: 0,
    statsDocWrites: 0,
  }

  const clone = <T,>(value: T): T =>
    value === undefined ? value : structuredClone(value)

  const countRead = (path: string) => {
    metrics.reads += 1
    if (path === `${CHALLENGE_COLLECTION}/${TEST_DAY}`) {
      metrics.challengeDocReads += 1
    } else if (path === `${CHALLENGE_COLLECTION}/${TEST_DAY}/stats/summary`) {
      metrics.statsDocReads += 1
    }
  }

  const countWrite = (path: string) => {
    metrics.writes += 1
    if (path === `${CHALLENGE_COLLECTION}/${TEST_DAY}/stats/summary`) {
      metrics.statsDocWrites += 1
    }
  }

  const makeDocRef = (path: string): FakeDocRef => ({
    path,
    collection: (name: string) => makeCollectionRef(`${path}/${name}`),
    get: async () => {
      countRead(path)
      const entry = store.get(path)
      return {
        exists: entry !== undefined,
        data: () => (entry ? clone(entry.data) : undefined),
      }
    },
  })

  const makeCollectionRef = (path: string): FakeCollectionRef => ({
    path,
    doc: (id: string) => makeDocRef(`${path}/${id}`),
  })

  const db = {
    collection: (name: string) => makeCollectionRef(name),
    runTransaction: async <T>(
      updateFn: (tx: {
        get(ref: FakeDocRef): Promise<{ exists: boolean; data(): unknown }>
        set(ref: FakeDocRef, data: unknown): void
      }) => Promise<T>,
    ): Promise<T> => {
      metrics.transactions += 1
      for (let attempt = 0; attempt < 250; attempt += 1) {
        let hasWritten = false
        const readVersions = new Map<string, number>()
        const pendingWrites = new Map<string, unknown>()

        const tx = {
          get: async (ref: FakeDocRef) => {
            if (hasWritten) {
              throw new Error(
                `Firestore read-after-write violation: "${ref.path}"`,
              )
            }
            countRead(ref.path)
            const entry = store.get(ref.path)
            readVersions.set(ref.path, entry?.version ?? 0)
            // Yield so concurrent final submissions genuinely contend on stats/summary.
            await Promise.resolve()
            return {
              exists: entry !== undefined,
              data: () => (entry ? clone(entry.data) : undefined),
            }
          },
          set: (ref: FakeDocRef, data: unknown) => {
            hasWritten = true
            pendingWrites.set(ref.path, clone(data))
          },
        }

        const result = await updateFn(tx)

        let conflict = false
        for (const [path, version] of readVersions) {
          if ((store.get(path)?.version ?? 0) !== version) {
            conflict = true
            break
          }
        }
        if (conflict) {
          metrics.retries += 1
          continue
        }

        for (const [path, value] of pendingWrites) {
          const nextVersion = (store.get(path)?.version ?? 0) + 1
          store.set(path, { data: value, version: nextVersion })
          countWrite(path)
        }
        return result
      }
      throw new Error('Exceeded max transaction retries during load test')
    },
  } as unknown as LoadTestFirestore

  return {
    db,
    metrics,
    seed(challenge: StoredDailyChallenge) {
      store.set(`${CHALLENGE_COLLECTION}/${challenge.day}`, {
        data: clone(challenge),
        version: 1,
      })
    },
  }
}

function deterministicPinFor(playerIndex: number, roundIndex: number): DailyPoint | null {
  const base = ROUND_POINTS[roundIndex]
  // Include occasional timeouts and exact pins so distribution spans 0..5000.
  if ((playerIndex + roundIndex) % 19 === 0) return null
  if (playerIndex % 11 === 0) return { lat: base.lat, lng: base.lng }
  const latOffset = (((playerIndex * 37 + roundIndex * 13) % 100) / 100) * 0.005
  const lngOffset = (((playerIndex * 53 + roundIndex * 7) % 100) / 100) * 0.004
  return {
    lat: Math.min(DEFAULT_DAILY_BOUNDS.north - 0.0005, base.lat + latOffset),
    lng: Math.max(DEFAULT_DAILY_BOUNDS.west + 0.0005, base.lng - lngOffset),
  }
}

async function main(): Promise<void> {
  const players = parsePlayersArg(process.argv.slice(2))
  clearChallengeCacheForTests()

  const metered = createMeteredFirestore()
  metered.seed(makeChallenge())

  const totalCalls = players * (1 + DAILY_ROUND_COUNT * 2) // 1 getDaily + 5 begin + 5 submit
  const startedAt = performance.now()

  const scores = await Promise.all(
    Array.from({ length: players }, async (_, p) => {
      const uid = `load-player-${p}`
      let nowMs = NOON_MS + p * 10
      await handleGetDaily(
        { db: metered.db, uid, nowMs, projectId: PROJECT_ID },
        {},
      )
      let finalScore = 0
      for (let r = 0; r < DAILY_ROUND_COUNT; r += 1) {
        await handleBeginRound(
          { db: metered.db, uid, nowMs, projectId: PROJECT_ID },
          { day: TEST_DAY, revision: TEST_REVISION, index: r },
        )
        nowMs += 500
        const submit = await handleSubmitRound(
          { db: metered.db, uid, nowMs, projectId: PROJECT_ID },
          {
            day: TEST_DAY,
            revision: TEST_REVISION,
            index: r,
            operationId: `load-p${p}-r${r}`,
            pin: deterministicPinFor(p, r),
          },
        )
        if (r === DAILY_ROUND_COUNT - 1) {
          finalScore = submit.totalScore
        }
        nowMs += 500
      }
      return finalScore
    }),
  )

  const elapsedMs = performance.now() - startedAt
  const summary = await readStatsSummary(metered.db, TEST_DAY)
  const expected = recomputeStatsFromScores(scores, summary?.updatedAtMs ?? NOON_MS)

  // Subtract the 1 verification read performed by readStatsSummary above.
  const gameReads = metered.metrics.reads - 1
  const warmCacheHits = totalCalls - metered.metrics.challengeDocReads
  const modeledReads = players * 12
  const modeledWrites = players * 11

  const meanOk =
    summary !== null &&
    summary.mean !== null &&
    expected.mean !== null &&
    Math.abs(summary.mean - expected.mean) < 1e-9
  const stdOk =
    summary !== null &&
    summary.standardDeviation !== null &&
    expected.standardDeviation !== null &&
    Math.abs(summary.standardDeviation - expected.standardDeviation) < 1e-9
  const exactMatch =
    summary !== null &&
    summary.count === expected.count &&
    summary.sum === expected.sum &&
    summary.sumSquares === expected.sumSquares &&
    meanOk &&
    stdOk

  console.log(`\nAggieGuessr Daily Load Test (${players} concurrent players)`)
  console.log('='.repeat(62))
  console.log(`Elapsed:               ${elapsedMs.toFixed(1)} ms`)
  console.log(`Total callable ops:    ${totalCalls} (1 get + 5 begin + 5 submit per player)`)
  console.log(`Challenge doc reads:   ${metered.metrics.challengeDocReads} (warm cache hits: ${warmCacheHits})`)
  console.log(`Transaction retries:   ${metered.metrics.retries}`)
  console.log(`Stats doc writes:      ${metered.metrics.statsDocWrites} (expected ${players})`)
  console.log('')
  console.log('Cost / Ops Model Comparison')
  console.log('-'.repeat(62))
  console.log(
    `${'Metric'.padEnd(24)} ${'Actual'.padStart(10)} ${'Model'.padStart(10)} ${'Delta'.padStart(10)} ${'Per player'.padStart(12)}`,
  )
  console.log(
    `${'Firestore reads'.padEnd(24)} ${String(gameReads).padStart(10)} ${String(modeledReads).padStart(10)} ${String(gameReads - modeledReads).padStart(10)} ${(gameReads / players).toFixed(2).padStart(12)}`,
  )
  console.log(
    `${'Firestore writes'.padEnd(24)} ${String(metered.metrics.writes).padStart(10)} ${String(modeledWrites).padStart(10)} ${String(metered.metrics.writes - modeledWrites).padStart(10)} ${(metered.metrics.writes / players).toFixed(2).padStart(12)}`,
  )
  console.log(
    `${'No-retry reads (ideal)'.padEnd(24)} ${String(modeledReads + metered.metrics.challengeDocReads).padStart(10)} ${String(modeledReads).padStart(10)} ${String(metered.metrics.challengeDocReads).padStart(10)} ${((modeledReads + metered.metrics.challengeDocReads) / players).toFixed(2).padStart(12)}`,
  )
  console.log('')
  console.log('Aggregate Accuracy Check')
  console.log('-'.repeat(62))
  console.log(`N (count):             actual=${summary?.count} expected=${expected.count}`)
  console.log(`S (sum):               actual=${summary?.sum} expected=${expected.sum}`)
  console.log(`Q (sumSquares):        actual=${summary?.sumSquares} expected=${expected.sumSquares}`)
  console.log(`mean:                  actual=${summary?.mean?.toFixed(6)} expected=${expected.mean?.toFixed(6)}`)
  console.log(`standardDeviation:     actual=${summary?.standardDeviation?.toFixed(6)} expected=${expected.standardDeviation?.toFixed(6)}`)
  console.log(`Exact recomputation:   ${exactMatch ? 'PASS' : 'FAIL'}`)
  console.log('')

  if (!exactMatch) {
    process.exitCode = 1
  }
}

main().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
