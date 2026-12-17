import { test } from 'node:test'
import * as assert from 'node:assert/strict'
import { evaluateForecasts, type ForecastEvaluationRecord } from './forecast-evaluation'

const baseTime = '2026-08-01T10:00:00.000Z'
const kickoff = '2026-08-01T15:00:00.000Z'

function record(overrides: Partial<ForecastEvaluationRecord> = {}): ForecastEvaluationRecord {
  return {
    fixtureId: 'fixture-1',
    forecastedAt: baseTime,
    kickoffAt: kickoff,
    actualOutcome: 'home',
    model: {
      version: 'test-model-v1',
      probabilities: { home: 0.7, draw: 0.2, away: 0.1 },
    },
    market: {
      capturedAt: '2026-08-01T09:55:00.000Z',
      probabilities: { home: 0.6, draw: 0.25, away: 0.15 },
    },
    ...overrides,
  }
}

test('scores a valid 1X2 forecast with log loss, multiclass Brier and RPS', () => {
  const report = evaluateForecasts([record()])
  assert.equal(report.forecastCount, 1)
  assert.ok(Math.abs(report.model.logLoss - -Math.log(0.7)) < 1e-12)
  assert.ok(Math.abs(report.model.brierScore - 0.14) < 1e-12)
  assert.ok(Math.abs(report.model.rankedProbabilityScore - 0.05) < 1e-12)
  assert.equal(report.model.accuracy, 1)
})

test('compares model and market on exactly the same fixtures', () => {
  const report = evaluateForecasts([
    record(),
    record({
      fixtureId: 'fixture-2',
      actualOutcome: 'away',
      model: { version: 'test-model-v1', probabilities: { home: 0.2, draw: 0.2, away: 0.6 } },
      market: {
        capturedAt: '2026-08-01T09:55:00.000Z',
        probabilities: { home: 0.25, draw: 0.25, away: 0.5 },
      },
    }),
    record({
      fixtureId: 'fixture-3',
      market: undefined,
    }),
  ])

  assert.equal(report.forecastCount, 3)
  assert.equal(report.marketCoverage, 2)
  assert.equal(report.matchedComparison?.count, 2)
  assert.equal(report.matchedComparison?.model.count, 2)
  assert.equal(report.matchedComparison?.market.count, 2)
})

test('rejects a market snapshot that was not available at forecast time', () => {
  assert.throws(
    () => evaluateForecasts([record({
      market: {
        capturedAt: '2026-08-01T10:01:00.000Z',
        probabilities: { home: 0.6, draw: 0.25, away: 0.15 },
      },
    })]),
    /Market snapshot must be captured at or before the forecast timestamp/,
  )
})

test('rejects a forecast timestamp after kickoff for pre-match evaluation', () => {
  assert.throws(
    () => evaluateForecasts([record({ forecastedAt: '2026-08-01T15:01:00.000Z' })]),
    /Pre-match forecast timestamp must be strictly before kickoff/,
  )
})

test('rejects probabilities that do not sum to one instead of silently normalizing', () => {
  assert.throws(
    () => evaluateForecasts([record({
      model: { version: 'test-model-v1', probabilities: { home: 0.7, draw: 0.2, away: 0.2 } },
    })]),
    /Model probabilities must sum to 1/,
  )
})

test('builds one-vs-rest calibration bins with counts and observed frequencies', () => {
  const report = evaluateForecasts([
    record(),
    record({ fixtureId: 'fixture-2', actualOutcome: 'away' }),
    record({ fixtureId: 'fixture-3', actualOutcome: 'draw' }),
  ], { calibrationBins: 5 })

  const homeBin = report.calibration.home[3]
  assert.equal(homeBin.count, 3)
  assert.notEqual(homeBin.meanPredicted, null)
  assert.notEqual(homeBin.observedFrequency, null)
  assert.ok(Math.abs(homeBin.meanPredicted! - 0.7) < 1e-12)
  assert.ok(Math.abs(homeBin.observedFrequency! - 1 / 3) < 1e-12)
})

test('rejects mixed model versions in one evaluation batch', () => {
  assert.throws(
    () => evaluateForecasts([
      record(),
      record({
        fixtureId: 'fixture-2',
        model: { version: 'test-model-v2', probabilities: { home: 0.4, draw: 0.3, away: 0.3 } },
      }),
    ]),
    /exactly one model version/,
  )
})

test('rejects duplicate fixture forecasts in a pre-match evaluation batch', () => {
  assert.throws(
    () => evaluateForecasts([
      record(),
      record({ forecastedAt: '2026-08-01T10:30:00.000Z' }),
    ]),
    /only one pre-match forecast per fixture/,
  )
})
