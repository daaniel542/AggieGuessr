import { onCall } from 'firebase-functions/v2/https'
import type {
  BeginRoundResponse,
  GetDailyResponse,
  SubmitRoundResponse,
} from '../../../shared/daily.ts'
import {
  DAILY_CALLABLE_OPTIONS,
  assertAppCheck,
  assertAuthenticated,
  assertRateLimit,
  getDb,
  getProjectId,
  getServerNowMs,
  toHttpsError,
} from '../platform/index.ts'
import {
  handleBeginRound,
  handleGetDaily,
  handleSubmitRound,
} from './service.ts'

const ENDPOINT_RATE_LIMITS = {
  getDaily: 20,
  beginRound: 10,
  submitRound: 10,
} as const

export const getDaily = onCall<unknown, Promise<GetDailyResponse>>(
  DAILY_CALLABLE_OPTIONS,
  async (request) => {
    try {
      assertAppCheck(request)
      const uid = assertAuthenticated(request)
      const nowMs = getServerNowMs()
      assertRateLimit(`daily:getDaily:${uid}`, {
        nowMs,
        maxRequests: ENDPOINT_RATE_LIMITS.getDaily,
      })
      return await handleGetDaily(
        {
          db: getDb(),
          uid,
          nowMs,
          projectId: getProjectId(),
        },
        request.data,
      )
    } catch (error) {
      throw toHttpsError(error)
    }
  },
)

export const beginRound = onCall<unknown, Promise<BeginRoundResponse>>(
  DAILY_CALLABLE_OPTIONS,
  async (request) => {
    try {
      assertAppCheck(request)
      const uid = assertAuthenticated(request)
      const nowMs = getServerNowMs()
      assertRateLimit(`daily:beginRound:${uid}`, {
        nowMs,
        maxRequests: ENDPOINT_RATE_LIMITS.beginRound,
      })
      return await handleBeginRound(
        {
          db: getDb(),
          uid,
          nowMs,
          projectId: getProjectId(),
        },
        request.data,
      )
    } catch (error) {
      throw toHttpsError(error)
    }
  },
)

export const submitRound = onCall<unknown, Promise<SubmitRoundResponse>>(
  DAILY_CALLABLE_OPTIONS,
  async (request) => {
    try {
      assertAppCheck(request)
      const uid = assertAuthenticated(request)
      const nowMs = getServerNowMs()
      assertRateLimit(`daily:submitRound:${uid}`, {
        nowMs,
        maxRequests: ENDPOINT_RATE_LIMITS.submitRound,
      })
      return await handleSubmitRound(
        {
          db: getDb(),
          uid,
          nowMs,
          projectId: getProjectId(),
        },
        request.data,
      )
    } catch (error) {
      throw toHttpsError(error)
    }
  },
)
