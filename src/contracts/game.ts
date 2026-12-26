import type { Round } from './catalog'
import type { Point } from './geo'

export const ROUND_DURATION_MS = 120_000
export const ROUND_DURATION_SECONDS = 120
export const WARNING_THRESHOLD_SECONDS = 30
export const CRITICAL_THRESHOLD_SECONDS = 10
export const FULL_SCORE_RADIUS_METERS = 20
export const MAX_ROUND_POINTS = 1000
export const RELEASE_PHOTOS_PER_RUN = 4
export const RELEASE_WALKS_PER_RUN = 1
export const RELEASE_MIN_PHOTOS = 8
export const RELEASE_MIN_WALKS = 2
export const LOAD_TIMEOUT_MS = 12_000

export type Phase =
  | 'home'
  | 'loading'
  | 'guessing'
  | 'revealed'
  | 'recap'
  | 'error'

export type SubmissionReason =
  | 'manual'
  | 'timeout_with_pin'
  | 'timeout_no_pin'

export type AppErrorCode =
  | 'asset_load'
  | 'map_load'
  | 'catalog_load'
  | 'scene_fallback'
  | 'timeout_load'

export interface AppError {
  readonly code: AppErrorCode
  readonly message: string
  readonly retryable: boolean
}

export interface RoundResult {
  readonly roundId: string
  readonly roundNumber: number
  readonly label: string
  readonly kind: 'photo' | 'walk'
  readonly startPoint: Point
  readonly guessPoint: Point | null
  readonly distanceMeters: number | null
  readonly points: number
  readonly reason: SubmissionReason
  readonly revealNote?: string
}

export interface GameState {
  readonly runId: number
  readonly phase: Phase
  readonly roundOrder: readonly string[]
  readonly currentIndex: number
  readonly roundToken: number
  readonly deadlineMs: number | null
  readonly mapReadyToken: number | null
  readonly sceneReadyToken: number | null
  readonly guessPoint: Point | null
  readonly results: readonly RoundResult[]
  readonly error: AppError | null
}

export type GameAction =
  | {
      readonly type: 'START_GAME'
      readonly roundOrder: readonly string[]
      readonly now: number
    }
  | {
      readonly type: 'MAP_READY'
      readonly roundToken: number
      readonly now: number
    }
  | {
      readonly type: 'SCENE_READY'
      readonly roundToken: number
      readonly now: number
    }
  | {
      readonly type: 'RESOURCE_ERROR'
      readonly roundToken: number
      readonly error: AppError
      readonly now: number
    }
  | {
      readonly type: 'RETRY_ROUND'
      readonly roundToken: number
      readonly now: number
    }
  | {
      readonly type: 'PLACE_PIN'
      readonly roundToken: number
      readonly point: Point
      readonly now: number
    }
  | {
      readonly type: 'SUBMIT_GUESS'
      readonly roundToken: number
      readonly now: number
    }
  | {
      readonly type: 'TICK'
      readonly now: number
    }
  | {
      readonly type: 'VISIBILITY_CHANGE'
      readonly now: number
    }
  | {
      readonly type: 'NEXT_ROUND'
      readonly now: number
    }
  | {
      readonly type: 'SEE_RESULTS'
      readonly now: number
    }
  | {
      readonly type: 'REPLAY'
      readonly roundOrder: readonly string[]
      readonly now: number
    }

export interface GameDeps {
  readonly distanceMeters: (a: Point, b: Point) => number
  readonly roundsById: Readonly<Record<string, Round>>
}
