import { test } from 'node:test'
import * as assert from 'node:assert/strict'
import { forecastBayesianPosteriorPredictive } from './bayesian-score-forecast'
import { fitBayesianAttackDefence } from './bayesian-attack-defence'
import type { HistoricalEloMatch } from './rolling-elo'
import type { PreMatchForecastContext, ForecastFeature } from './forecast-context'

function feature(value: number): ForecastFeature {
  return { value, truthClass: 'REAL', source: 'understat', observedAt: '2026-10-01T00:00:00Z', sampleSize: null }
}

function history(): HistoricalEloMatch[] {
  const rows: HistoricalEloMatch[] = []
  const teams = ['A', 'B', 'C', 'D']
  const start = Date.parse('2026-01-01T15:00:00Z')
  for (let index = 0; index < 120; index++) {
    const home = teams[index % 4]
    const away = teams[(index + 1 + Math.floor(index / 4)) % 4]
    if (home === away) continue
    const kickoff = new Date(start + index * 86_400_000)
    rows.push({
      fixtureId: `history-${index}`,
      competitionCode: 'PL',
      kickoffAt: kickoff,
      availableAt: new Date(kickoff.getTime() + 3 * 60 * 60 * 1000),
      homeTeamId: home,
      awayTeamId: away,
      homeGoals: home === 'A' ? 3 : home === 'C' ? 0 : 1,
      awayGoals: away === 'A' ? 2 : away === 'B' ? 0 : 1,
    })
  }
  return rows
}

function context(): PreMatchForecastContext {
  const target = {
    fixtureId: 'target',
    competitionCode: 'PL',
    forecastedAt: '2026-12-01T10:00:00.000Z',
    kickoffAt: '2026-12-01T15:00:00.000Z',
    homeTeamId: 'A',
    awayTeamId: 'B',
  }
  const posterior = fitBayesianAttackDefence(history(), target)

  return {
    status: 'ready',
    asOf: target.forecastedAt,
    match: {
      id: target.fixtureId,
      source: 'api-sports',
      sourceId: target.fixtureId,
      competition: 'Premier League',
      competitionCode: 'PL',
      season: '2026',
      kickoffAt: target.kickoffAt,
    },
    home: {
      teamId: 'A', name: 'A',
      xgPerGame: feature(1.5), xgaPerGame: feature(1.0),
      goalsConcededPerGame: feature(0.9), elo: feature(1550),
    },
    away: {
      teamId: 'B', name: 'B',
      xgPerGame: feature(1.2), xgaPerGame: feature(1.4),
      goalsConcededPerGame: feature(1.3), elo: feature(1480),
    },
    odds: {
      decimal: { home: 2.1, draw: 3.4, away: 3.6 },
      marginAdjusted: { home: 0.45, draw: 0.28, away: 0.27 },
      bookmaker: 'Test Market',
      source: 'test',
      capturedAt: '2026-12-01T09:00:00.000Z',
    },
    bayesianStrength: posterior,
    bayesianStrengthReason: null,
    history: {
      source: 'api-sports',
      competitionCode: 'PL',
      matchesExamined: 120,
      matchesUsedForElo: 120,
      excludedAfterForecast: 0,
      excludedUnavailableAtForecast: 0,
      sampleWindow: 10,
    },
    missing: [],
  }
}

test('produces a normalized posterior-predictive 1X2 distribution', () => {
  const result = forecastBayesianPosteriorPredictive(context(), { sampleCount: 3000, seed: 42 })
  const probabilities = [
    result.probabilities.homeWin.probability,
    result.probabilities.draw.probability,
    result.probabilities.awayWin.probability,
  ]
  assert.ok(probabilities.every(value => value >= 0 && value <= 1))
  assert.ok(Math.abs(probabilities.reduce((sum, value) => sum + value, 0) - 1) < 1e-12)
  assert.ok(result.expectedGoals.homeMean > 0, JSON.stringify({
    baseGoalRate: result.posterior.method,
    homeAttack: result.posterior.homeAttackMean,
    awayDefence: result.posterior.awayDefenceSusceptibilityMean,
    homeAdvantage: result.posterior.homeAdvantageMean,
    interval: result.expectedGoals.homeMean90Interval,
  }))
  assert.ok(result.expectedGoals.awayMean > 0)
  assert.ok(result.probabilities.homeWin.monteCarloStandardError >= 0)
  assert.ok(result.mostLikelyScorelines.length > 0)
})

test('is reproducible for a fixed seed and sample size', () => {
  const first = forecastBayesianPosteriorPredictive(context(), { sampleCount: 3000, seed: 123 })
  const second = forecastBayesianPosteriorPredictive(context(), { sampleCount: 3000, seed: 123 })
  assert.deepEqual(first, second)
})

test('declines to forecast when the posterior has insufficient data', () => {
  const ctx = context()
  const sparse = fitBayesianAttackDefence(history().slice(0, 6), {
    fixtureId: 'target',
    competitionCode: 'PL',
    forecastedAt: ctx.asOf,
    kickoffAt: ctx.match.kickoffAt,
    homeTeamId: 'A',
    awayTeamId: 'B',
  })
  assert.equal(sparse.status, 'insufficient-data')
  assert.throws(
    () => forecastBayesianPosteriorPredictive({ ...ctx, bayesianStrength: sparse }, { sampleCount: 1000 }),
    /insufficient data/,
  )
})

test('rejects invalid Monte Carlo sample counts', () => {
  assert.throws(
    () => forecastBayesianPosteriorPredictive(context(), { sampleCount: 10 }),
    /sampleCount must be an integer/,
  )
})
