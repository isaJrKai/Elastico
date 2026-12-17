import { test } from 'node:test'
import * as assert from 'node:assert/strict'
import { forecastWithIndependentPoissonXg } from './xg-poisson-baseline'
import type { PreMatchForecastContext, ForecastFeature } from './forecast-context'

function feature(value: number): ForecastFeature {
  return {
    value,
    truthClass: 'REAL',
    source: 'understat',
    observedAt: '2026-09-01T00:00:00.000Z',
    sampleSize: null,
  }
}

function context(overrides: Partial<PreMatchForecastContext> = {}): PreMatchForecastContext {
  return {
    status: 'ready',
    asOf: '2026-10-01T10:00:00.000Z',
    match: {
      id: 'match-1',
      source: 'api-sports',
      sourceId: 'fixture-1',
      competition: 'Premier League',
      competitionCode: 'PL',
      season: '2026',
      kickoffAt: '2026-10-01T15:00:00.000Z',
    },
    home: {
      teamId: 'home',
      name: 'Home FC',
      xgPerGame: feature(1.6),
      xgaPerGame: feature(1.1),
      goalsConcededPerGame: feature(1.0),
      elo: feature(1520),
    },
    away: {
      teamId: 'away',
      name: 'Away FC',
      xgPerGame: feature(1.2),
      xgaPerGame: feature(1.5),
      goalsConcededPerGame: feature(1.4),
      elo: feature(1480),
    },
    bayesianStrength: null,
    bayesianStrengthReason: null,
    odds: {
      decimal: { home: 2.1, draw: 3.4, away: 3.6 },
      marginAdjusted: { home: 0.45, draw: 0.28, away: 0.27 },
      bookmaker: 'Test Bookmaker',
      source: 'test-market',
      capturedAt: '2026-10-01T09:50:00.000Z',
    },
    history: {
      source: 'api-sports',
      competitionCode: 'PL',
      matchesExamined: 100,
      matchesUsedForElo: 80,
      excludedAfterForecast: 0,
      excludedUnavailableAtForecast: 0,
      sampleWindow: 10,
    },
    missing: [],
    ...overrides,
  }
}

test('produces a normalized 1X2 distribution and score matrix', () => {
  const result = forecastWithIndependentPoissonXg(context())
  const probabilities = [
    result.probabilities.homeWin,
    result.probabilities.draw,
    result.probabilities.awayWin,
  ]

  assert.ok(probabilities.every(value => Number.isFinite(value) && value >= 0 && value <= 1))
  assert.ok(Math.abs(probabilities.reduce((sum, value) => sum + value, 0) - 1) < 1e-12)

  const matrixMass = result.scoreDistribution.flat().reduce((sum, value) => sum + value, 0)
  assert.ok(Math.abs(matrixMass - 1) < 1e-12)
  assert.ok(result.truncation.omittedProbabilityMass >= 0)
  assert.equal(result.status, 'candidate-baseline')
})

test('uses each team xG against the opponent xGA', () => {
  const result = forecastWithIndependentPoissonXg(context())
  assert.ok(Math.abs(result.inputs.homeLambda - Math.sqrt(1.6 * 1.5)) < 1e-12)
  assert.ok(Math.abs(result.inputs.awayLambda - Math.sqrt(1.2 * 1.1)) < 1e-12)
})

test('returns a market comparison only when timestamped market data is available', () => {
  const result = forecastWithIndependentPoissonXg(context())
  assert.ok(result.marketComparison)
  assert.equal(
    forecastWithIndependentPoissonXg(context({ odds: null })).marketComparison,
    null,
  )
})

test('runs when required xG evidence exists even if unrelated evidence is missing', () => {
  const result = forecastWithIndependentPoissonXg(context({
    status: 'unavailable',
    missing: ['home.elo unavailable'],
  }))
  assert.equal(result.status, 'candidate-baseline')
  assert.equal(result.evidenceStatus, 'partial')
})

test('refuses null, negative or implausible xG-derived intensities', () => {
  assert.throws(() => forecastWithIndependentPoissonXg(context({
    home: { ...context().home, xgPerGame: { ...feature(0), value: null } },
  })), /Required xG\/xGA evidence unavailable/)

  assert.throws(() => forecastWithIndependentPoissonXg(context({
    home: { ...context().home, xgPerGame: feature(-1) },
  })), /Required xG\/xGA evidence unavailable/)

  assert.throws(() => forecastWithIndependentPoissonXg(context({
    home: { ...context().home, xgPerGame: feature(100) },
    away: { ...context().away, xgaPerGame: feature(100) },
  })), /Derived goal intensity exceeds/)
})
