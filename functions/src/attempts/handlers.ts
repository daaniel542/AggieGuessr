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

export const getDaily = onCall<unknown, Promise<GetDailyResponse>>(
  DAILY_CALLABLE_OPTIONS,
  async (request) => {
    try {
      const uid = assertAuthenticated(request)
      assertAppCheck(request)
      const nowMs = getServerNowMs()
      assertRateLimit(`daily:${uid}`, { nowMs })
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
      const uid = assertAuthenticated(request)
      assertAppCheck(request)
      const nowMs = getServerNowMs()
      assertRateLimit(`daily:${uid}`, { nowMs })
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
      const uid = assertAuthenticated(request)
      assertAppCheck(request)
      const nowMs = getServerNowMs()
      assertRateLimit(`daily:${uid}`, { nowMs })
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
