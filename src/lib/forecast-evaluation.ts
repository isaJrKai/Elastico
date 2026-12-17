/**
 * ELASTICO — Forecast Evaluation
 *
 * Pure, deterministic scoring utilities for pre-match 1X2 forecasts.
 * Market probabilities must already be margin-adjusted and must be sampled
 * no later than the model forecast timestamp.
 *
 * This module scores forecasts; it does not generate probabilities.
 */

export type ForecastOutcome = 'home' | 'draw' | 'away'

export interface OutcomeProbabilities {
  home: number
  draw: number
  away: number
}

export interface ForecastEvaluationRecord {
  fixtureId: string
  forecastedAt: string | Date
  kickoffAt: string | Date
  actualOutcome: ForecastOutcome
  model: {
    version: string
    probabilities: OutcomeProbabilities
  }
  market?: {
    capturedAt: string | Date
    probabilities: OutcomeProbabilities
  }
}

export interface ForecastMetrics {
  count: number
  logLoss: number
  brierScore: number
  rankedProbabilityScore: number
  accuracy: number
}

export interface CalibrationBin {
  lowerBound: number
  upperBound: number
  count: number
  meanPredicted: number | null
  observedFrequency: number | null
}

export interface OutcomeCalibration {
  home: CalibrationBin[]
  draw: CalibrationBin[]
  away: CalibrationBin[]
}

export interface ForecastEvaluationReport {
  forecastCount: number
  model: ForecastMetrics
  calibration: OutcomeCalibration
  marketCoverage: number
  market: ForecastMetrics | null
  matchedComparison: {
    count: number
    model: ForecastMetrics
    market: ForecastMetrics
  } | null
}

const OUTCOMES: ForecastOutcome[] = ['away', 'draw', 'home']
const PROBABILITY_TOLERANCE = 1e-6
const LOG_FLOOR = 1e-15

function timestamp(value: string | Date, field: string): number {
  const parsed = value instanceof Date ? value.getTime() : Date.parse(value)
  if (!Number.isFinite(parsed)) {
    throw new Error(`${field} must be a valid timestamp`)
  }
  return parsed
}

function validateProbabilities(
  probabilities: OutcomeProbabilities,
  label: string,
): void {
  const values = [probabilities.home, probabilities.draw, probabilities.away]
  if (!values.every(value => Number.isFinite(value) && value >= 0 && value <= 1)) {
    throw new Error(`${label} probabilities must all be finite values between 0 and 1`)
  }

  const total = values.reduce((sum, value) => sum + value, 0)
  if (Math.abs(total - 1) > PROBABILITY_TOLERANCE) {
    throw new Error(`${label} probabilities must sum to 1; received ${total}`)
  }
}

function validateRecord(record: ForecastEvaluationRecord): void {
  if (!record.fixtureId.trim()) throw new Error('fixtureId is required')
  if (!record.model.version.trim()) throw new Error('model.version is required')
  if (!OUTCOMES.includes(record.actualOutcome)) throw new Error('actualOutcome is invalid')

  const forecastedAt = timestamp(record.forecastedAt, 'forecastedAt')
  const kickoffAt = timestamp(record.kickoffAt, 'kickoffAt')
  if (forecastedAt >= kickoffAt) {
    throw new Error('Pre-match forecast timestamp must be strictly before kickoff')
  }

  validateProbabilities(record.model.probabilities, 'Model')

  if (record.market) {
    const capturedAt = timestamp(record.market.capturedAt, 'market.capturedAt')
    if (capturedAt > forecastedAt) {
      throw new Error('Market snapshot must be captured at or before the forecast timestamp')
    }
    validateProbabilities(record.market.probabilities, 'Market')
  }
}

function oneHot(outcome: ForecastOutcome): OutcomeProbabilities {
  return {
    home: outcome === 'home' ? 1 : 0,
    draw: outcome === 'draw' ? 1 : 0,
    away: outcome === 'away' ? 1 : 0,
  }
}

function calculateMetrics(
  records: ForecastEvaluationRecord[],
  getProbabilities: (record: ForecastEvaluationRecord) => OutcomeProbabilities,
): ForecastMetrics {
  if (records.length === 0) throw new Error('At least one forecast is required')

  let totalLogLoss = 0
  let totalBrier = 0
  let totalRps = 0
  let correct = 0

  for (const record of records) {
    const probabilities = getProbabilities(record)
    validateProbabilities(probabilities, 'Forecast')
    const actual = oneHot(record.actualOutcome)
    const actualProbability = probabilities[record.actualOutcome]

    totalLogLoss += -Math.log(Math.max(actualProbability, LOG_FLOOR))
    totalBrier +=
      (probabilities.home - actual.home) ** 2
      + (probabilities.draw - actual.draw) ** 2
      + (probabilities.away - actual.away) ** 2

    // Ordered result categories are away < draw < home, corresponding to
    // the sign of goal difference. RPS compares cumulative probabilities.
    const predictedAway = probabilities.away
    const predictedAwayOrDraw = probabilities.away + probabilities.draw
    const actualAway = actual.away
    const actualAwayOrDraw = actual.away + actual.draw
    totalRps += (
      (predictedAway - actualAway) ** 2
      + (predictedAwayOrDraw - actualAwayOrDraw) ** 2
    ) / 2

    const predictedOutcome: ForecastOutcome =
      probabilities.home >= probabilities.draw && probabilities.home >= probabilities.away
        ? 'home'
        : probabilities.draw >= probabilities.away
          ? 'draw'
          : 'away'
    if (predictedOutcome === record.actualOutcome) correct++
  }

  return {
    count: records.length,
    logLoss: totalLogLoss / records.length,
    brierScore: totalBrier / records.length,
    rankedProbabilityScore: totalRps / records.length,
    accuracy: correct / records.length,
  }
}

function buildCalibrationBins(
  records: ForecastEvaluationRecord[],
  outcome: ForecastOutcome,
  binCount: number,
): CalibrationBin[] {
  const bins: CalibrationBin[] = Array.from({ length: binCount }, (_, index) => ({
    lowerBound: index / binCount,
    upperBound: (index + 1) / binCount,
    count: 0,
    meanPredicted: null,
    observedFrequency: null,
  }))

  const sums = Array.from({ length: binCount }, () => ({
    predicted: 0,
    observed: 0,
  }))

  for (const record of records) {
    const probability = record.model.probabilities[outcome]
    const index = Math.min(binCount - 1, Math.floor(probability * binCount))
    bins[index].count++
    sums[index].predicted += probability
    sums[index].observed += record.actualOutcome === outcome ? 1 : 0
  }

  return bins.map((bin, index) => {
    if (bin.count === 0) return bin
    return {
      ...bin,
      meanPredicted: sums[index].predicted / bin.count,
      observedFrequency: sums[index].observed / bin.count,
    }
  })
}

/**
 * Evaluate model forecasts and, where available, compare against timestamped
 * market probabilities on exactly the same fixtures.
 *
 * Input market probabilities must be normalized (de-vigged) before calling.
 * The market snapshot is rejected if it was captured after the forecast.
 */
export function evaluateForecasts(
  records: ForecastEvaluationRecord[],
  options: { calibrationBins?: number } = {},
): ForecastEvaluationReport {
  if (records.length === 0) throw new Error('At least one forecast is required')

  for (const record of records) validateRecord(record)

  const modelVersions = new Set(records.map(record => record.model.version))
  if (modelVersions.size !== 1) {
    throw new Error('An evaluation batch must contain exactly one model version')
  }

  const fixtureIds = records.map(record => record.fixtureId)
  if (new Set(fixtureIds).size !== fixtureIds.length) {
    throw new Error('An evaluation batch may contain only one pre-match forecast per fixture')
  }

  const calibrationBins = options.calibrationBins ?? 10
  if (!Number.isInteger(calibrationBins) || calibrationBins < 2 || calibrationBins > 100) {
    throw new Error('calibrationBins must be an integer between 2 and 100')
  }

  const marketRecords = records.filter(record => record.market !== undefined)
  const modelMetrics = calculateMetrics(records, record => record.model.probabilities)

  const marketMetrics = marketRecords.length > 0
    ? calculateMetrics(marketRecords, record => record.market!.probabilities)
    : null

  const matchedComparison = marketRecords.length > 0
    ? {
        count: marketRecords.length,
        model: calculateMetrics(marketRecords, record => record.model.probabilities),
        market: marketMetrics!,
      }
    : null

  return {
    forecastCount: records.length,
    model: modelMetrics,
    calibration: {
      home: buildCalibrationBins(records, 'home', calibrationBins),
      draw: buildCalibrationBins(records, 'draw', calibrationBins),
      away: buildCalibrationBins(records, 'away', calibrationBins),
    },
    marketCoverage: marketRecords.length,
    market: marketMetrics,
    matchedComparison,
  }
}
