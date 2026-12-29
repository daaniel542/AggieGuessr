import {
  isDailyPointFinite,
  isValidDateKey,
  isValidOperationId,
  STATS_CACHE_TTL_MS,
  type DailyDateKey,
  type DailyStatsSummary,
} from '../../shared/daily'
import type {
  CachedPersonalResults,
  CachedStatsLookup,
  CachedStatsSnapshot,
  DailySyncMessage,
  PendingOperation,
  PendingPinRecord,
} from './types'

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
  readonly length?: number
  key?(index: number): string | null
}

export const DAILY_SYNC_CHANNEL_NAME = 'aggieguessr:daily:sync'
export const DAILY_SYNC_STORAGE_KEY = 'aggieguessr:daily:sync-signal'

const PREFIX = 'aggieguessr:daily:v1'

function enc(part: string): string {
  return encodeURIComponent(part)
}

export function dailyResultsCacheKey(
  projectId: string,
  uid: string,
  day: DailyDateKey,
  revision: string,
): string {
  return `${PREFIX}:results:${enc(projectId)}:${enc(uid)}:${enc(day)}:${enc(revision)}`
}

export function statsCacheKey(
  projectId: string,
  day: DailyDateKey,
  revision: string,
): string {
  return `${PREFIX}:stats:${enc(projectId)}:${enc(day)}:${enc(revision)}`
}

export function pendingOpKey(
  projectId: string,
  uid: string,
  day: DailyDateKey,
  revision: string,
  index: number,
): string {
  return `${PREFIX}:pending-op:${enc(projectId)}:${enc(uid)}:${enc(day)}:${enc(revision)}:${index}`
}

export function pendingPinKey(
  projectId: string,
  uid: string,
  day: DailyDateKey,
  revision: string,
  index: number,
): string {
  return `${PREFIX}:pending-pin:${enc(projectId)}:${enc(uid)}:${enc(day)}:${enc(revision)}:${index}`
}

export function fixtureStateKey(
  projectId: string,
  uid: string,
  day: DailyDateKey,
): string {
  return `${PREFIX}:fixture-attempt:${enc(projectId)}:${enc(uid)}:${enc(day)}`
}

/**
 * Returns `window.localStorage` when available and writable, or `null` in
 * Node/SSR/restricted-storage environments.
 */
export function getSafeLocalStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null
  try {
    const store = window.localStorage
    if (!store) return null
    const probeKey = `${PREFIX}:__probe__`
    store.setItem(probeKey, '1')
    store.removeItem(probeKey)
    return store
  } catch {
    return null
  }
}

function readJson<T>(storage: StorageLike | null, key: string): T | null {
  if (!storage) return null
  try {
    const raw = storage.getItem(key)
    if (!raw) return null
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

function writeJson(storage: StorageLike | null, key: string, value: unknown): boolean {
  if (!storage) return false
  try {
    storage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

function removeKey(storage: StorageLike | null, key: string): void {
  if (!storage) return
  try {
    storage.removeItem(key)
  } catch {
    // Ignore storage removal errors in restricted environments.
  }
}

export interface ResultsScope {
  readonly projectId: string
  readonly uid: string
  readonly day: DailyDateKey
  readonly revision: string
}

export interface StatsScope {
  readonly projectId: string
  readonly day: DailyDateKey
  readonly revision: string
}

export interface RoundScope extends ResultsScope {
  readonly index: number
}

export function savePersonalResults(
  storage: StorageLike | null,
  entry: CachedPersonalResults,
): boolean {
  if (!storage || !isValidDateKey(entry.day) || !Number.isFinite(entry.resetAtMs)) {
    return false
  }
  const key = dailyResultsCacheKey(entry.projectId, entry.uid, entry.day, entry.revision)
  return writeJson(storage, key, entry)
}

export function loadPersonalResults(
  storage: StorageLike | null,
  scope: ResultsScope & { readonly nowMs: number },
): CachedPersonalResults | null {
  const key = dailyResultsCacheKey(scope.projectId, scope.uid, scope.day, scope.revision)
  const parsed = readJson<CachedPersonalResults>(storage, key)
  if (!parsed) return null
  if (
    parsed.projectId !== scope.projectId ||
    parsed.uid !== scope.uid ||
    parsed.day !== scope.day ||
    parsed.revision !== scope.revision ||
    !Number.isFinite(parsed.resetAtMs) ||
    !Array.isArray(parsed.results)
  ) {
    removeKey(storage, key)
    return null
  }
  if (scope.nowMs >= parsed.resetAtMs) {
    removeKey(storage, key)
    return null
  }
  return parsed
}

export function computeStatsExpiryMs(fetchedAtMs: number, resetAtMs: number): number {
  return Math.min(fetchedAtMs + STATS_CACHE_TTL_MS, resetAtMs)
}

export function saveStatsSnapshot(
  storage: StorageLike | null,
  input: {
    readonly projectId: string
    readonly day: DailyDateKey
    readonly revision: string
    readonly stats: DailyStatsSummary | null
    readonly fetchedAtMs: number
    readonly resetAtMs: number
  },
): CachedStatsSnapshot {
  const snapshot: CachedStatsSnapshot = {
    projectId: input.projectId,
    day: input.day,
    revision: input.revision,
    stats: input.stats,
    fetchedAtMs: input.fetchedAtMs,
    resetAtMs: input.resetAtMs,
    expiresAtMs: computeStatsExpiryMs(input.fetchedAtMs, input.resetAtMs),
  }
  writeJson(storage, statsCacheKey(input.projectId, input.day, input.revision), snapshot)
  return snapshot
}

export function loadStatsSnapshot(
  storage: StorageLike | null,
  scope: StatsScope & { readonly nowMs: number },
): CachedStatsLookup | null {
  const key = statsCacheKey(scope.projectId, scope.day, scope.revision)
  const parsed = readJson<CachedStatsSnapshot>(storage, key)
  if (!parsed) return null
  if (
    parsed.projectId !== scope.projectId ||
    parsed.day !== scope.day ||
    parsed.revision !== scope.revision ||
    !Number.isFinite(parsed.fetchedAtMs) ||
    !Number.isFinite(parsed.expiresAtMs) ||
    !Number.isFinite(parsed.resetAtMs)
  ) {
    removeKey(storage, key)
    return null
  }
  const effectiveExpiry = Math.min(
    parsed.expiresAtMs,
    computeStatsExpiryMs(parsed.fetchedAtMs, parsed.resetAtMs),
  )
  const snapshot: CachedStatsSnapshot = {
    ...parsed,
    expiresAtMs: effectiveExpiry,
  }
  return {
    snapshot,
    stale: scope.nowMs >= effectiveExpiry,
  }
}

export function clearStatsSnapshot(
  storage: StorageLike | null,
  scope: StatsScope,
): void {
  removeKey(storage, statsCacheKey(scope.projectId, scope.day, scope.revision))
}

export function savePendingOperation(
  storage: StorageLike | null,
  operation: PendingOperation,
): boolean {
  if (!isValidOperationId(operation.operationId)) {
    throw new Error(`Invalid operationId "${operation.operationId}"`)
  }
  if (operation.pin !== null && !isDailyPointFinite(operation.pin)) {
    throw new Error('Cannot persist non-finite pending pin')
  }
  const key = pendingOpKey(
    operation.projectId,
    operation.uid,
    operation.day,
    operation.revision,
    operation.index,
  )
  return writeJson(storage, key, operation)
}

export function loadPendingOperation(
  storage: StorageLike | null,
  scope: RoundScope,
): PendingOperation | null {
  const key = pendingOpKey(
    scope.projectId,
    scope.uid,
    scope.day,
    scope.revision,
    scope.index,
  )
  const parsed = readJson<PendingOperation>(storage, key)
  if (!parsed) return null
  if (
    parsed.projectId !== scope.projectId ||
    parsed.uid !== scope.uid ||
    parsed.day !== scope.day ||
    parsed.revision !== scope.revision ||
    parsed.index !== scope.index ||
    !isValidOperationId(parsed.operationId)
  ) {
    removeKey(storage, key)
    return null
  }
  if (parsed.pin !== null && !isDailyPointFinite(parsed.pin)) {
    removeKey(storage, key)
    return null
  }
  return parsed
}

export function clearPendingOperation(
  storage: StorageLike | null,
  scope: RoundScope,
): void {
  removeKey(
    storage,
    pendingOpKey(scope.projectId, scope.uid, scope.day, scope.revision, scope.index),
  )
}

export function savePendingPin(
  storage: StorageLike | null,
  record: PendingPinRecord,
): boolean {
  if (!isDailyPointFinite(record.pin)) return false
  const key = pendingPinKey(
    record.projectId,
    record.uid,
    record.day,
    record.revision,
    record.index,
  )
  return writeJson(storage, key, record)
}

export function loadPendingPin(
  storage: StorageLike | null,
  scope: RoundScope,
): PendingPinRecord | null {
  const key = pendingPinKey(
    scope.projectId,
    scope.uid,
    scope.day,
    scope.revision,
    scope.index,
  )
  const parsed = readJson<PendingPinRecord>(storage, key)
  if (!parsed) return null
  if (
    parsed.projectId !== scope.projectId ||
    parsed.uid !== scope.uid ||
    parsed.day !== scope.day ||
    parsed.revision !== scope.revision ||
    parsed.index !== scope.index ||
    !isDailyPointFinite(parsed.pin)
  ) {
    removeKey(storage, key)
    return null
  }
  return parsed
}

export function clearPendingPin(
  storage: StorageLike | null,
  scope: RoundScope,
): void {
  removeKey(
    storage,
    pendingPinKey(scope.projectId, scope.uid, scope.day, scope.revision, scope.index),
  )
}

export interface DailySyncChannel {
  publish(message: Omit<DailySyncMessage, 'nonce' | 'timestampMs'>): void
  subscribe(listener: (message: DailySyncMessage) => void): () => void
  close(): void
}

function isDailySyncMessage(value: unknown): value is DailySyncMessage {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Partial<DailySyncMessage>
  return (
    typeof candidate.type === 'string' &&
    typeof candidate.projectId === 'string' &&
    typeof candidate.uid === 'string' &&
    typeof candidate.day === 'string' &&
    typeof candidate.revision === 'string' &&
    typeof candidate.timestampMs === 'number' &&
    typeof candidate.nonce === 'string'
  )
}

export function createDailySyncChannel(
  channelName: string = DAILY_SYNC_CHANNEL_NAME,
  storageKey: string = DAILY_SYNC_STORAGE_KEY,
): DailySyncChannel {
  const listeners = new Set<(message: DailySyncMessage) => void>()
  const seenNonces = new Set<string>()
  let channel: BroadcastChannel | null = null
  let closed = false

  const emit = (raw: unknown) => {
    if (closed || !isDailySyncMessage(raw)) return
    if (seenNonces.has(raw.nonce)) return
    seenNonces.add(raw.nonce)
    if (seenNonces.size > 100) {
      const oldest = seenNonces.values().next().value
      if (oldest !== undefined) seenNonces.delete(oldest)
    }
    for (const listener of listeners) {
      listener(raw)
    }
  }

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel(channelName)
      channel.addEventListener('message', (event: MessageEvent<unknown>) => {
        emit(event.data)
      })
    } catch {
      channel = null
    }
  }

  const handleStorageEvent = (event: StorageEvent) => {
    if (event.key !== storageKey || !event.newValue) return
    try {
      emit(JSON.parse(event.newValue) as unknown)
    } catch {
      // Ignore malformed cross-tab messages.
    }
  }

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('storage', handleStorageEvent)
  }

  const storage = getSafeLocalStorage()

  return {
    publish(partial) {
      if (closed) return
      const nonce = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
      const message: DailySyncMessage = {
        ...partial,
        timestampMs: Date.now(),
        nonce,
      }
      seenNonces.add(nonce)
      if (channel) {
        try {
          channel.postMessage(message)
        } catch {
          // Fall through to storage event fallback.
        }
      }
      if (storage) {
        writeJson(storage, storageKey, message)
      }
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    close() {
      if (closed) return
      closed = true
      listeners.clear()
      if (channel) {
        try {
          channel.close()
        } catch {
          // Ignore close errors.
        }
        channel = null
      }
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('storage', handleStorageEvent)
      }
    },
  }
}
