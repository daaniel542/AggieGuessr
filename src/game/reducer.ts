import {
  getRoundStartPoint,
  isFinitePoint,
  ROUND_DURATION_MS,
} from '../contracts'
import type {
  GameAction,
  GameDeps,
  GameState,
  RoundResult,
  SubmissionReason,
} from '../contracts'
import { scoreDistanceMeters } from './scoring'

/** Creates the initial idle home-screen game state. */
export function createInitialGameState(): GameState {
  return {
    runId: 0,
    phase: 'home',
    roundOrder: [],
    currentIndex: 0,
    roundToken: 0,
    deadlineMs: null,
    mapReadyToken: null,
    sceneReadyToken: null,
    guessPoint: null,
    results: [],
    error: null,
  }
}

function startRun(state: GameState, roundOrder: readonly string[]): GameState {
  return {
    runId: state.runId + 1,
    phase: 'loading',
    roundOrder: [...roundOrder],
    currentIndex: 0,
    roundToken: state.roundToken + 1,
    deadlineMs: null,
    mapReadyToken: null,
    sceneReadyToken: null,
    guessPoint: null,
    results: [],
    error: null,
  }
}

function finalizeRound(
  state: GameState,
  reason: SubmissionReason,
  deps: GameDeps,
): GameState {
  const roundId = state.roundOrder[state.currentIndex]
  if (!roundId) {
    throw new Error(
      `Cannot finalize round: no roundId at index ${state.currentIndex}`,
    )
  }

  const round = deps.roundsById[roundId]
  if (!round) {
    throw new Error(`Cannot finalize round: unknown round id "${roundId}"`)
  }

  const startPoint = getRoundStartPoint(round)
  const baseResult = {
    roundId: round.id,
    roundNumber: state.currentIndex + 1,
    label: round.label,
    kind: round.kind,
    startPoint,
    ...(round.revealNote !== undefined ? { revealNote: round.revealNote } : {}),
  }

  let result: RoundResult
  if (reason === 'timeout_no_pin') {
    result = {
      ...baseResult,
      guessPoint: null,
      distanceMeters: null,
      points: 0,
      reason: 'timeout_no_pin',
    }
  } else {
    if (state.guessPoint === null) {
      throw new Error(
        `Cannot finalize round "${round.id}" with reason "${reason}" without a guess pin`,
      )
    }
    const rawDistance = deps.distanceMeters(state.guessPoint, startPoint)
    const { meters, points } = scoreDistanceMeters(rawDistance)
    result = {
      ...baseResult,
      guessPoint: state.guessPoint,
      distanceMeters: meters,
      points,
      reason,
    }
  }

  return {
    ...state,
    phase: 'revealed',
    deadlineMs: null,
    error: null,
    results: [...state.results, result],
  }
}

function finalizeIfExpired(
  state: GameState,
  now: number,
  deps: GameDeps,
): GameState | null {
  if (
    state.deadlineMs === null ||
    (state.phase !== 'guessing' && state.phase !== 'error') ||
    now < state.deadlineMs
  ) {
    return null
  }

  const reason: SubmissionReason =
    state.guessPoint !== null ? 'timeout_with_pin' : 'timeout_no_pin'
  return finalizeRound(state, reason, deps)
}

function markSurfaceReady(
  state: GameState,
  surface: 'map' | 'scene',
  roundToken: number,
  now: number,
): GameState {
  if (roundToken !== state.roundToken || state.phase !== 'loading') {
    return state
  }

  const mapReadyToken =
    surface === 'map' ? state.roundToken : state.mapReadyToken
  const sceneReadyToken =
    surface === 'scene' ? state.roundToken : state.sceneReadyToken

  if (
    mapReadyToken === state.mapReadyToken &&
    sceneReadyToken === state.sceneReadyToken
  ) {
    return state
  }

  const bothReady =
    mapReadyToken === state.roundToken && sceneReadyToken === state.roundToken

  if (!bothReady) {
    return {
      ...state,
      mapReadyToken,
      sceneReadyToken,
    }
  }

  return {
    ...state,
    mapReadyToken,
    sceneReadyToken,
    phase: 'guessing',
    deadlineMs: state.deadlineMs ?? now + ROUND_DURATION_MS,
    error: null,
  }
}

/** Pure state transition reducer for the AggieGuessr run lifecycle. */
export function gameReducer(
  state: GameState,
  action: GameAction,
  deps: GameDeps,
): GameState {
  switch (action.type) {
    case 'START_GAME': {
      if (state.phase !== 'home' || action.roundOrder.length === 0) {
        return state
      }
      return startRun(state, action.roundOrder)
    }

    case 'MAP_READY': {
      return markSurfaceReady(state, 'map', action.roundToken, action.now)
    }

    case 'SCENE_READY': {
      return markSurfaceReady(state, 'scene', action.roundToken, action.now)
    }

    case 'RESOURCE_ERROR': {
      if (action.roundToken !== state.roundToken) {
        return state
      }
      if (state.phase === 'loading') {
        return {
          ...state,
          phase: 'error',
          error: action.error,
          deadlineMs: null,
        }
      }
      if (
        state.phase === 'guessing' ||
        (state.phase === 'error' && state.deadlineMs !== null)
      ) {
        const expired = finalizeIfExpired(state, action.now, deps)
        if (expired) {
          return expired
        }
        return {
          ...state,
          error: action.error,
        }
      }
      return state
    }

    case 'RETRY_ROUND': {
      if (action.roundToken !== state.roundToken) {
        return state
      }
      if (state.phase === 'error' && state.deadlineMs === null) {
        return {
          ...state,
          phase: 'loading',
          roundToken: state.roundToken + 1,
          mapReadyToken: null,
          sceneReadyToken: null,
          deadlineMs: null,
          error: null,
        }
      }
      if (
        state.deadlineMs !== null &&
        (state.phase === 'guessing' || state.phase === 'error')
      ) {
        const expired = finalizeIfExpired(state, action.now, deps)
        if (expired) {
          return expired
        }
        if (state.error === null) {
          return state
        }
        return {
          ...state,
          error: null,
        }
      }
      return state
    }

    case 'PLACE_PIN': {
      if (
        action.roundToken !== state.roundToken ||
        state.phase !== 'guessing'
      ) {
        return state
      }
      const expired = finalizeIfExpired(state, action.now, deps)
      if (expired) {
        return expired
      }
      if (!isFinitePoint(action.point)) {
        return state
      }
      return {
        ...state,
        guessPoint: action.point,
      }
    }

    case 'SUBMIT_GUESS': {
      if (
        action.roundToken !== state.roundToken ||
        state.phase !== 'guessing'
      ) {
        return state
      }
      const expired = finalizeIfExpired(state, action.now, deps)
      if (expired) {
        return expired
      }
      if (state.guessPoint === null) {
        return state
      }
      return finalizeRound(state, 'manual', deps)
    }

    case 'TICK':
    case 'VISIBILITY_CHANGE': {
      const expired = finalizeIfExpired(state, action.now, deps)
      return expired ?? state
    }

    case 'NEXT_ROUND': {
      if (
        state.phase !== 'revealed' ||
        state.currentIndex + 1 >= state.roundOrder.length
      ) {
        return state
      }
      return {
        ...state,
        phase: 'loading',
        currentIndex: state.currentIndex + 1,
        roundToken: state.roundToken + 1,
        deadlineMs: null,
        mapReadyToken: null,
        sceneReadyToken: null,
        guessPoint: null,
        error: null,
      }
    }

    case 'SEE_RESULTS': {
      if (
        state.phase !== 'revealed' ||
        state.currentIndex + 1 < state.roundOrder.length
      ) {
        return state
      }
      return {
        ...state,
        phase: 'recap',
      }
    }

    case 'REPLAY': {
      if (state.phase !== 'recap' || action.roundOrder.length === 0) {
        return state
      }
      return startRun(state, action.roundOrder)
    }
  }
}
