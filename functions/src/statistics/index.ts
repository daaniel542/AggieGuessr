export {
  DEFAULT_NORMAL_CURVE_SAMPLES,
  addScoreToStats,
  assertValidTotalScore,
  buildNormalCurvePoints,
  computePersonalDelta,
  createEmptyStatsRaw,
  recomputeStatsFromScores,
  toStatsSummary,
  type NormalCurvePoint,
  type PersonalDelta,
} from './math.ts'

export {
  STATS_DOC_ID,
  getStatsDocRef,
  parseStatsDoc,
  readStatsInTransaction,
  readStatsSummary,
  writeStatsIncrementInTransaction,
} from './store.ts'
