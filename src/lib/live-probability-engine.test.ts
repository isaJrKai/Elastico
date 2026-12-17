import { test } from 'node:test'
import * as assert from 'node:assert/strict'
import {
  forecastLiveMatch,
  gammaRatePriorFromMoments,
  type LiveProbabilityInput,
} from './live-probability-engine'

function input(overrides: Partial<LiveProbabilityInput> = {}): LiveProbabilityInput {
  const kickoffAt = '2026-12-18T12:00:00.000Z'
  const homePrior = {
    fixtureId: 'fixture-1',
    teamId: 'home-1',
    shape: 8,
    rate: 5,
    asOf: '2026-12-18T11:59:59.000Z',
    sourceModel: 'bayesian-attack-defence-candidate-v1',
    calibrationStatus: 'candidate' as const,
  }
  const awayPrior = {
    fixtureId: 'fixture-1',
    teamId: 'away-1',
    shape: 6,
    rate: 5,
    asOf: '2026-12-18T11:59:59.000Z',
    sourceModel: 'bayesian-attack-defence-candidate-v1',
    calibrationStatus: 'candidate' as const,
  }
  return {
    fixtureId: 'fixture-1',
    kickoffAt,
    asOf: '2026-12-18T13:00:00.000Z',
    homeTeamId: 'home-1',
    awayTeamId: 'away-1',
    homePrior,
    awayPrior,
    observation: {
      fixtureId: 'fixture-1',
      provider: 'api-sports',
      providerFixtureId: '12345',
      capturedAt: '2026-12-18T13:00:00.000Z',
      period: 'second-half',
      minute: 60,
      homeGoals: 1,
      awayGoals: 0,
    },
    ...overrides,
  }
}

test('updates Gamma goal-rate posteriors with observed score and elapsed exposure', () => {
  const result = forecastLiveMatch(input())

  assert.equal(result.posterior.home.shape, 9)
  assert.equal(result.posterior.away.shape, 6)
  assert.ok(Math.abs(result.posterior.home.rate - (5 + 60 / 90)) < 1e-12)
  assert.ok(Math.abs(result.posterior.away.rate - (5 + 60 / 90)) < 1e-12)
  assert.equal(result.status, 'candidate')
  assert.equal(result.promotionEligible, false)
})

test('returns normalized 1X2 probabilities from an exact posterior predictive score distribution', () => {
  const result = forecastLiveMatch(input())
  const live = result.probabilities.live
  const total = live.home + live.draw + live.away

  assert.ok(Math.abs(total - 1) < 1e-10)
  assert.ok(live.home >= 0 && live.home <= 1)
  assert.ok(live.draw >= 0 && live.draw <= 1)
  assert.ok(live.away >= 0 && live.away <= 1)
  assert.ok(result.probabilities.over2_5 >= 0 && result.probabilities.over2_5 <= 1)
  assert.ok(result.probabilities.under2_5 >= 0 && result.probabilities.under2_5 <= 1)
  assert.ok(result.probabilities.bothTeamsToScore >= 0 && result.probabilities.bothTeamsToScore <= 1)
  assert.ok(Math.abs(result.probabilities.over2_5 + result.probabilities.under2_5 - 1) < 1e-12)
})

test('reports change from kickoff probabilities rather than presenting the live estimate in isolation', () => {
  const result = forecastLiveMatch(input())
  assert.ok(Math.abs(
    result.probabilities.changeSinceKickoff.home
      - (result.probabilities.live.home - result.probabilities.atKickoff.home),
  ) < 1e-12)
  assert.ok(Math.abs(
    result.probabilities.changeSinceKickoff.draw
      - (result.probabilities.live.draw - result.probabilities.atKickoff.draw),
  ) < 1e-12)
  assert.ok(Math.abs(
    result.probabilities.changeSinceKickoff.away
      - (result.probabilities.live.away - result.probabilities.atKickoff.away),
  ) < 1e-12)
})

test('at minute 90 the final score distribution becomes deterministic', () => {
  const base = input()
  const result = forecastLiveMatch({
    ...base,
    asOf: '2026-12-18T13:30:00.000Z',
    observation: {
      ...base.observation,
      capturedAt: '2026-12-18T13:30:00.000Z',
      period: 'second-half',
      minute: 90,
      homeGoals: 2,
      awayGoals: 1,
    },
  })

  assert.deepEqual(result.probabilities.live, { home: 1, draw: 0, away: 0 })
  assert.deepEqual(result.mostLikelyFinalScores, [{ home: 2, away: 1, probability: 1 }])
  assert.equal(result.regulationGoalsRemaining.home.mean, 0)
  assert.equal(result.regulationGoalsRemaining.away.mean, 0)
})

test('rejects stale observations', () => {
  const base = input()
  assert.throws(() => forecastLiveMatch({
    ...base,
    asOf: '2026-12-18T13:05:00.000Z',
    observation: {
      ...base.observation,
      capturedAt: '2026-12-18T13:00:00.000Z',
    },
  }), /stale/)
})

test('rejects observations for a different fixture', () => {
  const base = input()
  assert.throws(() => forecastLiveMatch({
    ...base,
    observation: { ...base.observation, fixtureId: 'another-fixture' },
  }), /different fixture/)
})

test('rejects priors that were created after kickoff', () => {
  const base = input()
  assert.throws(() => forecastLiveMatch({
    ...base,
    homePrior: { ...base.homePrior, asOf: '2026-12-18T12:00:01.000Z' },
  }), /no later than kickoff/)
})

test('rejects extra-time minutes in the regulation-only baseline', () => {
  const base = input()
  assert.throws(() => forecastLiveMatch({
    ...base,
    observation: { ...base.observation, minute: 105 },
  }), /regulation-time minutes/)
})

test('accepts first-half stoppage time using the elapsed match clock', () => {
  const base = input()
  const result = forecastLiveMatch({
    ...base,
    asOf: '2026-12-18T12:47:00.000Z',
    observation: {
      ...base.observation,
      capturedAt: '2026-12-18T12:47:00.000Z',
      period: 'first-half',
      minute: 47,
      homeGoals: 0,
      awayGoals: 0,
    },
  })
  assert.equal(result.observation.minute, 47)
  assert.equal(result.observation.period, 'first-half')
})

test('rejects invalid halftime phase/minute combinations', () => {
  const base = input()
  assert.throws(() => forecastLiveMatch({
    ...base,
    observation: { ...base.observation, period: 'half-time', minute: 46 },
  }), /Half-time observation/)
})

test('moment-matches a Gamma rate prior from positive mean and variance', () => {
  const result = gammaRatePriorFromMoments({ mean: 1.5, variance: 0.3 })
  assert.ok(Math.abs(result.shape - 7.5) < 1e-12)
  assert.ok(Math.abs(result.rate - 5) < 1e-12)
})

test('rejects degenerate moment-matched priors', () => {
  assert.throws(() => gammaRatePriorFromMoments({ mean: 0, variance: 0.2 }), /mean/)
  assert.throws(() => gammaRatePriorFromMoments({ mean: 1, variance: 0 }), /variance/)
})

test('fails closed if the prior predictive tail is too large for the configured score grid', () => {
  const base = input()
  assert.throws(() => forecastLiveMatch({
    ...base,
    homePrior: { ...base.homePrior, shape: 0.1, rate: 0.01 },
    awayPrior: { ...base.awayPrior, shape: 0.1, rate: 0.01 },
    maxFutureGoals: 10,
  }), /tail exceeds/)
})
