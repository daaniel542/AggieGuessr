import { describe, expect, it } from 'vitest'
import {
  getRoundStartPoint,
  ROUND_DURATION_MS,
  type AppError,
  type GameDeps,
  type GameState,
  type PhotoRound,
  type Point,
  type Round,
  type WalkRound,
} from '../contracts'
import {
  computeRemainingSeconds,
  computeTotalScore,
  createInitialGameState,
  drawRoundOrder,
  gameReducer,
  haversineDistanceMeters,
  isCriticalTime,
  isWarningTime,
  scoreDistanceMeters,
} from './index'

function makePhotoRound(
  id: string,
  camera: Point = { lat: 38.5422, lng: -121.7495 },
  revealNote?: string,
): PhotoRound {
  return {
    kind: 'photo',
    id,
    label: `Photo ${id}`,
    ...(revealNote !== undefined ? { revealNote } : {}),
    assetId: `asset-${id}`,
    camera,
  }
}

function makeWalkRound(
  id: string,
  startCamera: Point = { lat: 38.5382, lng: -121.7496 },
  endCamera: Point = { lat: 38.5386, lng: -121.7491 },
): WalkRound {
  return {
    kind: 'walk',
    id,
    label: `Walk ${id}`,
    revealNote: `Started at ${id}`,
    startNodeId: `${id}-n0`,
    initialYaw: 0,
    initialPitch: 0,
    fallbackAssetId: `fallback-${id}`,
    nodes: [
      {
        id: `${id}-n0`,
        sphereAssetId: `sphere-${id}-0`,
        camera: startCamera,
        links: [
          {
            targetNodeId: `${id}-n1`,
            yaw: 15,
            pitch: 0,
            arrivalYaw: 10,
            label: 'Step forward',
          },
        ],
      },
      {
        id: `${id}-n1`,
        sphereAssetId: `sphere-${id}-1`,
        camera: endCamera,
        links: [],
      },
    ],
  }
}

function makeReleaseCatalog(): Round[] {
  return [
    ...Array.from({ length: 8 }, (_, index) =>
      makePhotoRound(`p${index + 1}`, {
        lat: 38.535 + index * 0.001,
        lng: -121.755 + index * 0.001,
      }),
    ),
    makeWalkRound('w1', { lat: 38.54, lng: -121.75 }),
    makeWalkRound('w2', { lat: 38.541, lng: -121.748 }),
  ]
}

function makeDeps(rounds: readonly Round[]): GameDeps {
  const roundsById: Record<string, Round> = {}
  for (const round of rounds) {
    roundsById[round.id] = round
  }
  return {
    distanceMeters: haversineDistanceMeters,
    roundsById,
  }
}

function makeSeededRng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 0x1_0000_0000
  }
}

function makeError(code: AppError['code'] = 'asset_load'): AppError {
  return {
    code,
    message: `Failed with ${code}`,
    retryable: true,
  }
}

function startAndReady(
  roundOrder: readonly string[],
  deps: GameDeps,
  startNow = 1_000,
  readyOrder: 'map-first' | 'scene-first' = 'map-first',
): GameState {
  let state = createInitialGameState()
  state = gameReducer(
    state,
    { type: 'START_GAME', roundOrder, now: startNow },
    deps,
  )
  const token = state.roundToken
  if (readyOrder === 'map-first') {
    state = gameReducer(
      state,
      { type: 'MAP_READY', roundToken: token, now: startNow + 100 },
      deps,
    )
    state = gameReducer(
      state,
      { type: 'SCENE_READY', roundToken: token, now: startNow + 250 },
      deps,
    )
  } else {
    state = gameReducer(
      state,
      { type: 'SCENE_READY', roundToken: token, now: startNow + 100 },
      deps,
    )
    state = gameReducer(
      state,
      { type: 'MAP_READY', roundToken: token, now: startNow + 250 },
      deps,
    )
  }
  return state
}

describe('scoreDistanceMeters', () => {
  it.each([
    [0, 0, 1000],
    [20, 20, 1000],
    [20.4, 20, 1000],
    [20.5, 21, 999],
    [21, 21, 999],
    [32, 32, 988],
    [120, 120, 900],
    [520, 520, 500],
    [1019, 1019, 1],
    [1020, 1020, 0],
    [5000, 5000, 0],
  ])('scores %f m as %i m / %i pts', (input, expectedMeters, expectedPoints) => {
    expect(scoreDistanceMeters(input)).toEqual({
      meters: expectedMeters,
      points: expectedPoints,
    })
  })

  it('rejects negative, NaN, and infinite distances', () => {
    expect(() => scoreDistanceMeters(-0.1)).toThrow(RangeError)
    expect(() => scoreDistanceMeters(Number.NaN)).toThrow(RangeError)
    expect(() => scoreDistanceMeters(Number.POSITIVE_INFINITY)).toThrow(RangeError)
  })
})

describe('haversineDistanceMeters', () => {
  const memorialUnion: Point = { lat: 38.5422, lng: -121.7496 }
  const shieldsLibrary: Point = { lat: 38.5396, lng: -121.7494 }

  it('returns 0 for identical coordinates and matches expected UC Davis distance', () => {
    expect(haversineDistanceMeters(memorialUnion, memorialUnion)).toBe(0)

    const muToShields = haversineDistanceMeters(memorialUnion, shieldsLibrary)
    expect(muToShields).toBeGreaterThan(280)
    expect(muToShields).toBeLessThan(300)
    expect(haversineDistanceMeters(shieldsLibrary, memorialUnion)).toBeCloseTo(
      muToShields,
      8,
    )
  })

  it('rejects non-finite coordinates', () => {
    expect(() =>
      haversineDistanceMeters({ lat: Number.NaN, lng: -121.75 }, memorialUnion),
    ).toThrow(RangeError)
    expect(() =>
      haversineDistanceMeters(memorialUnion, { lat: 91, lng: -121.75 }),
    ).toThrow(RangeError)
  })
})

describe('remaining time helpers', () => {
  it('rounds remaining seconds up at the 0:01 boundary and clamps at 0', () => {
    expect(computeRemainingSeconds(null, 500)).toBeNull()
    expect(computeRemainingSeconds(121_000, 1_000)).toBe(120)
    expect(computeRemainingSeconds(10_000, 9_001)).toBe(1)
    expect(computeRemainingSeconds(10_000, 9_999)).toBe(1)
    expect(computeRemainingSeconds(10_000, 10_000)).toBe(0)
    expect(computeRemainingSeconds(10_000, 15_000)).toBe(0)
  })

  it('classifies warning (<= 30s) and critical (<= 10s) bands accurately', () => {
    expect(isWarningTime(null)).toBe(false)
    expect(isWarningTime(31)).toBe(false)
    expect(isWarningTime(30)).toBe(true)
    expect(isWarningTime(11)).toBe(true)
    expect(isWarningTime(10)).toBe(true)
    expect(isWarningTime(1)).toBe(true)
    expect(isWarningTime(0)).toBe(false)

    expect(isCriticalTime(null)).toBe(false)
    expect(isCriticalTime(11)).toBe(false)
    expect(isCriticalTime(10)).toBe(true)
    expect(isCriticalTime(1)).toBe(true)
    expect(isCriticalTime(0)).toBe(false)
  })
})

describe('drawRoundOrder', () => {
  it('draws 4 distinct photos and 1 walk deterministically for a seeded RNG', () => {
    const catalog = makeReleaseCatalog()
    const byId = new Map(catalog.map((round) => [round.id, round]))

    const runA = drawRoundOrder(catalog, 'release', makeSeededRng(42))
    const runB = drawRoundOrder(catalog, 'release', makeSeededRng(42))
    const runC = drawRoundOrder(catalog, 'release', makeSeededRng(99))

    expect(runA).toEqual(runB)
    expect(runA).toHaveLength(5)
    expect(new Set(runA).size).toBe(5)

    const photos = runA.filter((id) => byId.get(id)?.kind === 'photo')
    const walks = runA.filter((id) => byId.get(id)?.kind === 'walk')
    expect(photos).toHaveLength(4)
    expect(walks).toHaveLength(1)
    expect(runC).not.toEqual(runA)
  })

  it('rejects insufficient release catalogs with a descriptive error', () => {
    const tooFewPhotos = [
      ...Array.from({ length: 7 }, (_, i) => makePhotoRound(`p${i + 1}`)),
      makeWalkRound('w1'),
      makeWalkRound('w2'),
    ]
    expect(() => drawRoundOrder(tooFewPhotos, 'release')).toThrow(
      /at least 8 photo rounds and 2 walk rounds/i,
    )

    const tooFewWalks = [
      ...Array.from({ length: 8 }, (_, i) => makePhotoRound(`p${i + 1}`)),
      makeWalkRound('w1'),
    ]
    expect(() => drawRoundOrder(tooFewWalks, 'release')).toThrow(
      /at least 8 photo rounds and 2 walk rounds/i,
    )
  })

  it('rejects duplicate round IDs', () => {
    const rounds = [makePhotoRound('dup'), makePhotoRound('dup')]
    expect(() => drawRoundOrder(rounds, 'fixture')).toThrow(/Duplicate round id/i)
  })

  it('returns the single ID unshuffled for a 1-round fixture and shuffles multi-round fixtures', () => {
    const single = [makePhotoRound('only')]
    const rngThatWouldThrow = () => {
      throw new Error('RNG should not be called for 1-round fixture')
    }
    expect(drawRoundOrder(single, 'fixture', rngThatWouldThrow)).toEqual(['only'])

    const multi = [
      makePhotoRound('f1'),
      makePhotoRound('f2'),
      makePhotoRound('f3'),
      makePhotoRound('f4'),
      makePhotoRound('f5'),
      makePhotoRound('f6'),
    ]
    const order = drawRoundOrder(multi, 'fixture', makeSeededRng(7))
    expect(order).toHaveLength(5)
    expect(new Set(order).size).toBe(5)
    expect(order.every((id) => ['f1', 'f2', 'f3', 'f4', 'f5', 'f6'].includes(id))).toBe(
      true,
    )
  })

  it('throws for an empty fixture catalog', () => {
    expect(() => drawRoundOrder([], 'fixture')).toThrow(/at least 1 round/i)
  })
})

describe('gameReducer', () => {
  it('starts idle on home, ignores duplicate Start and empty roundOrder', () => {
    const rounds = [makePhotoRound('r1')]
    const deps = makeDeps(rounds)
    const initial = createInitialGameState()

    expect(initial.phase).toBe('home')
    expect(initial.deadlineMs).toBeNull()
    expect(initial.results).toEqual([])

    const emptyStart = gameReducer(
      initial,
      { type: 'START_GAME', roundOrder: [], now: 0 },
      deps,
    )
    expect(emptyStart).toBe(initial)

    const started = gameReducer(
      initial,
      { type: 'START_GAME', roundOrder: ['r1'], now: 100 },
      deps,
    )
    expect(started.phase).toBe('loading')
    expect(started.runId).toBe(1)
    expect(started.roundToken).toBe(1)
    expect(started.deadlineMs).toBeNull()

    const doubleStart = gameReducer(
      started,
      { type: 'START_GAME', roundOrder: ['r1'], now: 150 },
      deps,
    )
    expect(doubleStart).toBe(started)
  })

  it('ignores stale ready tokens and starts the 2:00 deadline only once both surfaces are ready in either order', () => {
    const rounds = [makePhotoRound('r1')]
    const deps = makeDeps(rounds)

    let state = gameReducer(
      createInitialGameState(),
      { type: 'START_GAME', roundOrder: ['r1'], now: 1_000 },
      deps,
    )
    const staleMap = gameReducer(
      state,
      { type: 'MAP_READY', roundToken: 0, now: 1_010 },
      deps,
    )
    expect(staleMap).toBe(state)

    const mapFirst = startAndReady(['r1'], deps, 1_000, 'map-first')
    expect(mapFirst.phase).toBe('guessing')
    expect(mapFirst.deadlineMs).toBe(1_250 + ROUND_DURATION_MS)

    const sceneFirst = startAndReady(['r1'], deps, 1_000, 'scene-first')
    expect(sceneFirst.phase).toBe('guessing')
    expect(sceneFirst.deadlineMs).toBe(1_250 + ROUND_DURATION_MS)

    // Duplicate ready never resets deadline
    const afterDupReady = gameReducer(
      mapFirst,
      { type: 'MAP_READY', roundToken: mapFirst.roundToken, now: 50_000 },
      deps,
    )
    expect(afterDupReady).toBe(mapFirst)
  })

  it('supports pin replacement, rejects non-finite pins, scores manual submit once, and ignores duplicate submit', () => {
    const startPoint: Point = { lat: 38.5422, lng: -121.7495 }
    const firstPin: Point = { lat: 38.55, lng: -121.76 }
    const rounds = [makePhotoRound('r1', startPoint, 'Near MU')]
    const deps = makeDeps(rounds)

    let state = startAndReady(['r1'], deps, 0)
    const token = state.roundToken

    // Cannot submit without a pin
    expect(
      gameReducer(state, { type: 'SUBMIT_GUESS', roundToken: token, now: 500 }, deps),
    ).toBe(state)

    state = gameReducer(
      state,
      { type: 'PLACE_PIN', roundToken: token, point: firstPin, now: 500 },
      deps,
    )
    expect(state.guessPoint).toEqual(firstPin)

    // Non-finite / out-of-range pins are rejected
    expect(
      gameReducer(
        state,
        {
          type: 'PLACE_PIN',
          roundToken: token,
          point: { lat: Number.NaN, lng: -121.75 },
          now: 600,
        },
        deps,
      ),
    ).toBe(state)
    expect(
      gameReducer(
        state,
        {
          type: 'PLACE_PIN',
          roundToken: token,
          point: { lat: 95, lng: -121.75 },
          now: 600,
        },
        deps,
      ),
    ).toBe(state)

    // Replacing pin updates guessPoint
    state = gameReducer(
      state,
      { type: 'PLACE_PIN', roundToken: token, point: startPoint, now: 700 },
      deps,
    )
    expect(state.guessPoint).toEqual(startPoint)

    // Manual submit locks result and stops timer
    state = gameReducer(
      state,
      { type: 'SUBMIT_GUESS', roundToken: token, now: 1_000 },
      deps,
    )
    expect(state.phase).toBe('revealed')
    expect(state.deadlineMs).toBeNull()
    expect(state.results).toHaveLength(1)
    expect(state.results[0]).toEqual({
      roundId: 'r1',
      roundNumber: 1,
      label: 'Photo r1',
      kind: 'photo',
      startPoint,
      guessPoint: startPoint,
      distanceMeters: 0,
      points: 1000,
      reason: 'manual',
      revealNote: 'Near MU',
    })

    // Duplicate submit is ignored
    expect(
      gameReducer(state, { type: 'SUBMIT_GUESS', roundToken: token, now: 1_200 }, deps),
    ).toBe(state)
  })

  it('scores walk rounds against startNodeId camera regardless of other nodes', () => {
    const startCamera: Point = { lat: 38.5382, lng: -121.7496 }
    const endCamera: Point = { lat: 38.545, lng: -121.74 }
    const walk = makeWalkRound('w1', startCamera, endCamera)
    const deps = makeDeps([walk])

    let state = startAndReady(['w1'], deps, 0)
    state = gameReducer(
      state,
      {
        type: 'PLACE_PIN',
        roundToken: state.roundToken,
        point: getRoundStartPoint(walk),
        now: 1_000,
      },
      deps,
    )
    state = gameReducer(
      state,
      { type: 'SUBMIT_GUESS', roundToken: state.roundToken, now: 2_000 },
      deps,
    )
    expect(state.results[0]?.startPoint).toEqual(startCamera)
    expect(state.results[0]?.distanceMeters).toBe(0)
    expect(state.results[0]?.points).toBe(1000)
  })

  it('finalizes timeout_with_pin and timeout_no_pin via TICK and VISIBILITY_CHANGE', () => {
    const startPoint: Point = { lat: 38.5422, lng: -121.7495 }
    const rounds = [makePhotoRound('r1', startPoint), makePhotoRound('r2', startPoint)]
    const deps = makeDeps(rounds)

    // timeout_with_pin via TICK
    let stateWithPin = startAndReady(['r1'], deps, 0)
    const deadline = stateWithPin.deadlineMs!
    stateWithPin = gameReducer(
      stateWithPin,
      {
        type: 'PLACE_PIN',
        roundToken: stateWithPin.roundToken,
        point: startPoint,
        now: 1_000,
      },
      deps,
    )
    stateWithPin = gameReducer(
      stateWithPin,
      { type: 'TICK', now: deadline },
      deps,
    )
    expect(stateWithPin.phase).toBe('revealed')
    expect(stateWithPin.deadlineMs).toBeNull()
    expect(stateWithPin.results[0]?.reason).toBe('timeout_with_pin')
    expect(stateWithPin.results[0]?.distanceMeters).toBe(0)
    expect(stateWithPin.results[0]?.points).toBe(1000)

    // timeout_no_pin via VISIBILITY_CHANGE
    let stateNoPin = startAndReady(['r2'], deps, 0)
    stateNoPin = gameReducer(
      stateNoPin,
      { type: 'VISIBILITY_CHANGE', now: stateNoPin.deadlineMs! + 5_000 },
      deps,
    )
    expect(stateNoPin.phase).toBe('revealed')
    expect(stateNoPin.deadlineMs).toBeNull()
    expect(stateNoPin.results[0]?.reason).toBe('timeout_no_pin')
    expect(stateNoPin.results[0]?.guessPoint).toBeNull()
    expect(stateNoPin.results[0]?.distanceMeters).toBeNull()
    expect(stateNoPin.results[0]?.points).toBe(0)
  })

  it('prefers timeout over SUBMIT_GUESS at now === deadlineMs and preserves prior pin on PLACE_PIN at expiry', () => {
    const startPoint: Point = { lat: 38.5422, lng: -121.7495 }
    const otherPoint: Point = { lat: 38.55, lng: -121.76 }
    const deps = makeDeps([makePhotoRound('r1', startPoint)])

    // Simultaneous submit at exact deadline with pin -> timeout_with_pin
    let s1 = startAndReady(['r1'], deps, 0)
    s1 = gameReducer(
      s1,
      { type: 'PLACE_PIN', roundToken: s1.roundToken, point: startPoint, now: 1_000 },
      deps,
    )
    s1 = gameReducer(
      s1,
      { type: 'SUBMIT_GUESS', roundToken: s1.roundToken, now: s1.deadlineMs! },
      deps,
    )
    expect(s1.results[0]?.reason).toBe('timeout_with_pin')

    // PLACE_PIN at expiry keeps the previous valid pin
    let s2 = startAndReady(['r1'], deps, 0)
    s2 = gameReducer(
      s2,
      { type: 'PLACE_PIN', roundToken: s2.roundToken, point: startPoint, now: 1_000 },
      deps,
    )
    s2 = gameReducer(
      s2,
      { type: 'PLACE_PIN', roundToken: s2.roundToken, point: otherPoint, now: s2.deadlineMs! },
      deps,
    )
    expect(s2.phase).toBe('revealed')
    expect(s2.results[0]?.reason).toBe('timeout_with_pin')
    expect(s2.results[0]?.guessPoint).toEqual(startPoint)
    expect(s2.results[0]?.distanceMeters).toBe(0)
    expect(s2.results[0]?.points).toBe(1000)

    // PLACE_PIN at expiry with no prior pin -> timeout_no_pin
    let s3 = startAndReady(['r1'], deps, 0)
    s3 = gameReducer(
      s3,
      { type: 'PLACE_PIN', roundToken: s3.roundToken, point: otherPoint, now: s3.deadlineMs! },
      deps,
    )
    expect(s3.phase).toBe('revealed')
    expect(s3.results[0]?.reason).toBe('timeout_no_pin')
    expect(s3.results[0]?.guessPoint).toBeNull()
    expect(s3.results[0]?.distanceMeters).toBeNull()
    expect(s3.results[0]?.points).toBe(0)
  })

  it('keeps the clock stopped across RESOURCE_ERROR and RETRY_ROUND before start', () => {
    const deps = makeDeps([makePhotoRound('r1')])
    let state = gameReducer(
      createInitialGameState(),
      { type: 'START_GAME', roundOrder: ['r1'], now: 0 },
      deps,
    )
    const token1 = state.roundToken

    // One surface finishes before error
    state = gameReducer(
      state,
      { type: 'MAP_READY', roundToken: token1, now: 100 },
      deps,
    )
    state = gameReducer(
      state,
      { type: 'RESOURCE_ERROR', roundToken: token1, error: makeError(), now: 200 },
      deps,
    )
    expect(state.phase).toBe('error')
    expect(state.deadlineMs).toBeNull()
    expect(state.error?.code).toBe('asset_load')

    // Retry increments roundToken, clears ready tokens, keeps clock stopped
    state = gameReducer(
      state,
      { type: 'RETRY_ROUND', roundToken: token1, now: 300 },
      deps,
    )
    expect(state.phase).toBe('loading')
    expect(state.roundToken).toBe(token1 + 1)
    expect(state.mapReadyToken).toBeNull()
    expect(state.sceneReadyToken).toBeNull()
    expect(state.deadlineMs).toBeNull()
    expect(state.error).toBeNull()

    // Stale ready callback from previous attempt is ignored
    const afterStale = gameReducer(
      state,
      { type: 'SCENE_READY', roundToken: token1, now: 350 },
      deps,
    )
    expect(afterStale).toBe(state)
  })

  it('preserves deadline on mid-round RESOURCE_ERROR and RETRY_ROUND, and lets expiry win', () => {
    const startPoint: Point = { lat: 38.5422, lng: -121.7495 }
    const deps = makeDeps([makePhotoRound('r1', startPoint)])

    let state = startAndReady(['r1'], deps, 0)
    const originalDeadline = state.deadlineMs!

    // Non-expired error preserves guessing state and deadline
    state = gameReducer(
      state,
      {
        type: 'RESOURCE_ERROR',
        roundToken: state.roundToken,
        error: makeError('scene_fallback'),
        now: 5_000,
      },
      deps,
    )
    expect(state.phase).toBe('guessing')
    expect(state.deadlineMs).toBe(originalDeadline)
    expect(state.error?.code).toBe('scene_fallback')

    // Non-expired retry clears error without moving deadline
    state = gameReducer(
      state,
      { type: 'RETRY_ROUND', roundToken: state.roundToken, now: 6_000 },
      deps,
    )
    expect(state.phase).toBe('guessing')
    expect(state.deadlineMs).toBe(originalDeadline)
    expect(state.error).toBeNull()

    // Error at expiry lets expiry win and finalizes
    state = gameReducer(
      state,
      {
        type: 'RESOURCE_ERROR',
        roundToken: state.roundToken,
        error: makeError('map_load'),
        now: originalDeadline,
      },
      deps,
    )
    expect(state.phase).toBe('revealed')
    expect(state.deadlineMs).toBeNull()
    expect(state.results[0]?.reason).toBe('timeout_no_pin')
  })

  it('enforces NEXT_ROUND vs SEE_RESULTS for 1-round fixture and 5-round release, and resets cleanly on REPLAY', () => {
    const catalog = makeReleaseCatalog()
    const deps = makeDeps(catalog)

    // 1-round fixture
    let fixtureState = startAndReady([catalog[0]!.id], deps, 0)
    fixtureState = gameReducer(
      fixtureState,
      {
        type: 'PLACE_PIN',
        roundToken: fixtureState.roundToken,
        point: getRoundStartPoint(catalog[0]!),
        now: 1_000,
      },
      deps,
    )
    fixtureState = gameReducer(
      fixtureState,
      { type: 'SUBMIT_GUESS', roundToken: fixtureState.roundToken, now: 2_000 },
      deps,
    )
    expect(
      gameReducer(fixtureState, { type: 'NEXT_ROUND', now: 3_000 }, deps),
    ).toBe(fixtureState)
    fixtureState = gameReducer(
      fixtureState,
      { type: 'SEE_RESULTS', now: 3_000 },
      deps,
    )
    expect(fixtureState.phase).toBe('recap')

    // 5-round release run
    const order1 = drawRoundOrder(catalog, 'release', makeSeededRng(123))
    let state = startAndReady(order1, deps, 0)

    for (let i = 0; i < 5; i += 1) {
      const round = deps.roundsById[order1[i]!]!
      if (i === 4) {
        // Timeout without pin on round 5
        state = gameReducer(
          state,
          { type: 'TICK', now: state.deadlineMs! },
          deps,
        )
      } else {
        state = gameReducer(
          state,
          {
            type: 'PLACE_PIN',
            roundToken: state.roundToken,
            point: getRoundStartPoint(round),
            now: 1_000,
          },
          deps,
        )
        state = gameReducer(
          state,
          { type: 'SUBMIT_GUESS', roundToken: state.roundToken, now: 2_000 },
          deps,
        )
      }

      if (i < 4) {
        expect(
          gameReducer(state, { type: 'SEE_RESULTS', now: 3_000 }, deps),
        ).toBe(state)
        const prevToken = state.roundToken
        state = gameReducer(state, { type: 'NEXT_ROUND', now: 3_000 }, deps)
        expect(state.phase).toBe('loading')
        expect(state.currentIndex).toBe(i + 1)
        expect(state.roundToken).toBe(prevToken + 1)
        expect(state.guessPoint).toBeNull()
        expect(state.deadlineMs).toBeNull()
        expect(state.mapReadyToken).toBeNull()
        expect(state.sceneReadyToken).toBeNull()

        state = gameReducer(
          state,
          { type: 'MAP_READY', roundToken: state.roundToken, now: 3_100 },
          deps,
        )
        state = gameReducer(
          state,
          { type: 'SCENE_READY', roundToken: state.roundToken, now: 3_200 },
          deps,
        )
      }
    }

    expect(state.phase).toBe('revealed')
    expect(state.results).toHaveLength(5)
    expect(computeTotalScore(state.results)).toBe(4000)
    expect(
      gameReducer(state, { type: 'NEXT_ROUND', now: 4_000 }, deps),
    ).toBe(state)

    state = gameReducer(state, { type: 'SEE_RESULTS', now: 4_000 }, deps)
    expect(state.phase).toBe('recap')

    // REPLAY resets cleanly and increments runId & roundToken
    const prevRunId = state.runId
    const prevRoundToken = state.roundToken
    const order2 = drawRoundOrder(catalog, 'release', makeSeededRng(456))
    state = gameReducer(
      state,
      { type: 'REPLAY', roundOrder: order2, now: 5_000 },
      deps,
    )
    expect(state.phase).toBe('loading')
    expect(state.runId).toBe(prevRunId + 1)
    expect(state.roundToken).toBe(prevRoundToken + 1)
    expect(state.currentIndex).toBe(0)
    expect(state.roundOrder).toEqual(order2)
    expect(state.results).toEqual([])
    expect(state.guessPoint).toBeNull()
    expect(state.deadlineMs).toBeNull()
    expect(state.mapReadyToken).toBeNull()
    expect(state.sceneReadyToken).toBeNull()
    expect(state.error).toBeNull()
  })
})
