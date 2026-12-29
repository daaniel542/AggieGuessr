import type { RefObject } from 'react'
import type {
  DailyAttemptStatus,
  DailyStatsSummary,
} from '../../shared/daily'
import type { Asset, Credit, Round } from './catalog'
import type { AppError, Phase, RoundResult } from './game'
import type { Bounds, Point } from './geo'

export interface SceneStatus {
  readonly isWalk: boolean
  readonly isFallback: boolean
  readonly currentNodeId: string | null
  readonly canReset: boolean
  readonly fallbackMessage: string | null
  readonly stepError: string | null
}

export interface CampusMapProps {
  readonly bounds: Bounds
  readonly phase: Phase
  readonly roundToken: number
  readonly expanded: boolean
  readonly onToggleExpanded: (expanded: boolean) => void
  readonly guessPoint: Point | null
  /** Completed round only. Must be null outside revealed and recap. */
  readonly revealResult: RoundResult | null
  readonly onPinChange: (point: Point) => void
  readonly onPinRejected?: (message: string) => void
  readonly onReady: (roundToken: number) => void
  readonly onError: (roundToken: number, error: AppError) => void
  readonly expandButtonRef?: RefObject<HTMLButtonElement | null>
}

export interface SceneViewerProps {
  readonly round: Round
  readonly assets: Readonly<Record<string, Asset>>
  readonly roundToken: number
  readonly phase: Phase
  readonly resetSignal: number
  readonly onReady: (roundToken: number) => void
  readonly onError: (roundToken: number, error: AppError) => void
  readonly onStatusChange?: (status: SceneStatus) => void
}

export interface HomeProps {
  readonly coverImageUrl: string
  readonly coverImageAlt: string
  readonly coverCredit?: Credit
  readonly roundCount: number
  readonly roundDurationSeconds: number
  readonly onStart: () => void
  readonly loadError?: string | null
  readonly onRetry?: () => void
  readonly dailyStatus?: DailyAttemptStatus
  readonly dailyDay?: string | null
  readonly resetAtMs?: number | null
  readonly serverTimeMs?: number | null
  readonly isBusy?: boolean
  readonly completedRounds?: number
  readonly totalScore?: number | null
  readonly maxScore?: number | null
  readonly statusMessage?: string | null
}

export interface GameHudProps {
  readonly roundNumber: number
  readonly totalRounds: number
  readonly remainingSeconds: number | null
  readonly isWarning: boolean
  readonly isCritical: boolean
  readonly phase: Phase
  readonly isWalk: boolean
  readonly isFallback: boolean
  readonly canResetScene: boolean
  readonly hasPin: boolean
  readonly mapExpanded: boolean
  readonly mapVisible: boolean
  readonly onHideMap: () => void
  readonly canSubmit: boolean
  readonly fallbackMessage: string | null
  readonly stepError: string | null
  readonly pinFeedback: string | null
  readonly error: AppError | null
  readonly onSubmit: () => void
  readonly onResetView: () => void
  readonly onToggleMapExpanded: () => void
  readonly onRetry: () => void
  readonly expandButtonRef?: RefObject<HTMLButtonElement | null>
}

export interface RevealPanelProps {
  readonly result: RoundResult
  readonly isLastRound: boolean
  readonly onAdvance: () => void
  readonly photo?: Asset
}

export interface CreditEntry {
  readonly roundId: string
  readonly id: string
  readonly label: string
  readonly credit: Credit
}

export interface RecapProps {
  readonly bounds: Bounds
  readonly photosByRound: Readonly<Record<string, Asset>>
  readonly results: readonly RoundResult[]
  readonly totalScore: number
  readonly maxScore: number
  readonly credits: readonly CreditEntry[]
  readonly stats?: DailyStatsSummary | null
  readonly statsState?: 'ready' | 'loading' | 'unavailable' | 'sample'
  readonly statsUpdatedAtMs?: number | null
  readonly resetAtMs?: number | null
  readonly day?: string | null
  readonly onRetryStats?: () => void
}
