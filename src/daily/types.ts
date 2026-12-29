import type {
  BeginRoundRequest,
  BeginRoundResponse,
  DailyAttemptStatus,
  DailyDateKey,
  DailyErrorCode,
  DailyErrorDetails,
  DailyPoint,
  DailyRoundResult,
  DailyStatsSummary,
  GetDailyResponse,
  SubmitRoundRequest,
  SubmitRoundResponse,
} from '../../shared/daily'

export interface DailyEmulatorConfig {
  readonly authHost: string
  readonly functionsHost: string
  readonly functionsPort: number
}

export interface DailyClientConfig {
  readonly projectId: string
  readonly region: string
  readonly apiKey: string
  readonly authDomain: string
  readonly appId: string
  readonly storageBucket?: string
  readonly messagingSenderId?: string
  readonly measurementId?: string
  readonly appCheckSiteKey?: string
  readonly appCheckDebugToken?: string | boolean
  readonly useEmulators: boolean
  readonly emulators: DailyEmulatorConfig
}

export interface DailyIdentity {
  readonly projectId: string
  readonly uid: string
}

export interface CachedStatsSnapshot {
  readonly projectId: string
  readonly day: DailyDateKey
  readonly revision: string
  readonly stats: DailyStatsSummary | null
  readonly fetchedAtMs: number
  readonly expiresAtMs: number
  readonly resetAtMs: number
}

export interface CachedStatsLookup {
  readonly snapshot: CachedStatsSnapshot
  readonly stale: boolean
}

export interface CachedPersonalResults {
  readonly projectId: string
  readonly uid: string
  readonly day: DailyDateKey
  readonly revision: string
  readonly status: DailyAttemptStatus
  readonly totalRounds: number
  readonly results: readonly DailyRoundResult[]
  readonly totalScore: number
  readonly resetAtMs: number
  readonly cachedAtMs: number
}

export interface PendingOperation {
  readonly projectId: string
  readonly uid: string
  readonly day: DailyDateKey
  readonly revision: string
  readonly index: number
  readonly operationId: string
  readonly pin: DailyPoint | null
  readonly createdAtMs: number
  readonly attempts: number
}

export interface PendingPinRecord {
  readonly projectId: string
  readonly uid: string
  readonly day: DailyDateKey
  readonly revision: string
  readonly index: number
  readonly pin: DailyPoint
  readonly updatedAtMs: number
}

export type DailySyncMessageType =
  | 'daily_updated'
  | 'round_submitted'
  | 'attempt_completed'

export interface DailySyncMessage {
  readonly type: DailySyncMessageType
  readonly projectId: string
  readonly uid: string
  readonly day: DailyDateKey
  readonly revision: string
  readonly status?: DailyAttemptStatus
  readonly timestampMs: number
  readonly nonce: string
}

export interface GetDailyOptions {
  readonly day?: DailyDateKey
  readonly bypassStatsCache?: boolean
  readonly forceRefresh?: boolean
}

export type ClientDailyResponse = GetDailyResponse & { readonly cachedAtMs?: number }

export interface DailyClient {
  readonly mode: 'firebase' | 'fixture'
  readonly projectId: string
  getIdentity(): Promise<DailyIdentity>
  getDaily(options?: GetDailyOptions): Promise<ClientDailyResponse>
  beginRound(request: BeginRoundRequest): Promise<BeginRoundResponse>
  submitRound(request: SubmitRoundRequest): Promise<SubmitRoundResponse>
}

export class DailyClientError extends Error {
  readonly code: DailyErrorCode
  readonly retryable: boolean
  readonly details?: DailyErrorDetails

  constructor(
    code: DailyErrorCode,
    message: string,
    options?: { retryable?: boolean; details?: DailyErrorDetails; cause?: unknown },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined)
    this.name = 'DailyClientError'
    this.code = code
    this.retryable = options?.retryable ?? isDefaultRetryableCode(code)
    this.details = options?.details
  }
}

function isDefaultRetryableCode(code: DailyErrorCode): boolean {
  return code === 'internal' || code === 'rate_limited'
}
