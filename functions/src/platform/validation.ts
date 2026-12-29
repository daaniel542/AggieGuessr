import {
  DAILY_ROUND_COUNT,
  isDailyPointFinite,
  isDailyPointInBounds,
  isValidDateKey,
  isValidOperationId,
} from '../../../shared/daily.ts'
import type {
  BeginRoundRequest,
  DailyBounds,
  DailyDateKey,
  DailyPoint,
  GetDailyRequest,
  SubmitRoundRequest,
} from '../../../shared/daily.ts'
import { DailyDomainError } from './callable.ts'

const GET_DAILY_ALLOWED_KEYS = new Set(['day'])
const BEGIN_ROUND_ALLOWED_KEYS = new Set(['day', 'revision', 'index'])
const SUBMIT_ROUND_ALLOWED_KEYS = new Set([
  'day',
  'revision',
  'index',
  'operationId',
  'pin',
])
const PIN_ALLOWED_KEYS = new Set(['lat', 'lng'])
const REVISION_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/

function invalidArgument(message: string): DailyDomainError {
  return new DailyDomainError('invalid_argument', message, { retryable: false })
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function assertAllowedKeys(
  record: Record<string, unknown>,
  allowedKeys: ReadonlySet<string>,
  label: string,
): void {
  for (const key in record) {
    if (Object.prototype.hasOwnProperty.call(record, key) && !allowedKeys.has(key)) {
      throw invalidArgument(`Unexpected field "${key}" in ${label}.`)
    }
  }
}

function parseDayKey(value: unknown): DailyDateKey {
  if (typeof value !== 'string' || !isValidDateKey(value)) {
    throw invalidArgument('day must be a valid YYYY-MM-DD calendar date key.')
  }
  return value
}

function parseRevision(value: unknown): string {
  if (typeof value !== 'string' || !REVISION_PATTERN.test(value)) {
    throw invalidArgument('revision must be a valid non-empty identifier.')
  }
  return value
}

function parseRoundIndex(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 0 ||
    value >= DAILY_ROUND_COUNT
  ) {
    throw invalidArgument(`index must be an integer between 0 and ${DAILY_ROUND_COUNT - 1}.`)
  }
  return value
}

function parseOperationId(value: unknown): string {
  if (typeof value !== 'string' || !isValidOperationId(value)) {
    throw invalidArgument(
      'operationId must be 8-128 characters using letters, numbers, ".", "_", ":", or "-".',
    )
  }
  return value
}

function parsePinShape(value: unknown): DailyPoint | null {
  if (value === null) {
    return null
  }
  if (!isPlainObject(value)) {
    throw invalidArgument('pin must be a { lat, lng } object or null.')
  }
  assertAllowedKeys(value, PIN_ALLOWED_KEYS, 'pin')

  const lat = value.lat
  const lng = value.lng
  if (typeof lat !== 'number' || typeof lng !== 'number') {
    throw invalidArgument('pin.lat and pin.lng must be finite numbers.')
  }

  const point: DailyPoint = { lat, lng }
  if (!isDailyPointFinite(point)) {
    throw invalidArgument('pin coordinates must be finite geographic coordinates.')
  }
  return point
}

/** Validates that a pin is either null or a finite coordinate inside `bounds`. */
export function assertValidPin(
  pin: DailyPoint | null,
  bounds: DailyBounds,
): DailyPoint | null {
  const normalized = parsePinShape(pin)
  if (normalized === null) {
    return null
  }
  if (!isDailyPointInBounds(normalized, bounds)) {
    throw invalidArgument('pin coordinates are outside the playable campus bounds.')
  }
  return normalized
}

/** Validates `getDaily` input and rejects unexpected or forged client fields. */
export function validateGetDailyRequest(data: unknown): GetDailyRequest {
  if (data === undefined || data === null) {
    return {}
  }
  if (!isPlainObject(data)) {
    throw invalidArgument('getDaily payload must be an object.')
  }
  assertAllowedKeys(data, GET_DAILY_ALLOWED_KEYS, 'getDaily request')

  if (data.day === undefined) {
    return {}
  }
  return { day: parseDayKey(data.day) }
}

/** Validates `beginRound` input and rejects unexpected or forged client fields. */
export function validateBeginRoundRequest(data: unknown): BeginRoundRequest {
  if (!isPlainObject(data)) {
    throw invalidArgument('beginRound payload must be an object.')
  }
  assertAllowedKeys(data, BEGIN_ROUND_ALLOWED_KEYS, 'beginRound request')

  return {
    day: parseDayKey(data.day),
    revision: parseRevision(data.revision),
    index: parseRoundIndex(data.index),
  }
}

/**
 * Validates `submitRound` request shape before challenge bounds are loaded.
 * Always follow with `assertValidPin(request.pin, challenge.bounds)` before accepting a guess.
 */
export function validateSubmitRoundRequestShape(data: unknown): SubmitRoundRequest {
  if (!isPlainObject(data)) {
    throw invalidArgument('submitRound payload must be an object.')
  }
  assertAllowedKeys(data, SUBMIT_ROUND_ALLOWED_KEYS, 'submitRound request')

  if (!Object.prototype.hasOwnProperty.call(data, 'pin')) {
    throw invalidArgument('submitRound request must include a pin field (object or null).')
  }

  return {
    day: parseDayKey(data.day),
    revision: parseRevision(data.revision),
    index: parseRoundIndex(data.index),
    operationId: parseOperationId(data.operationId),
    pin: parsePinShape(data.pin),
  }
}

/** Validates `submitRound` input including challenge playable-bounds enforcement. */
export function validateSubmitRoundRequest(
  data: unknown,
  bounds: DailyBounds,
): SubmitRoundRequest {
  const shape = validateSubmitRoundRequestShape(data)
  return {
    ...shape,
    pin: assertValidPin(shape.pin, bounds),
  }
}
