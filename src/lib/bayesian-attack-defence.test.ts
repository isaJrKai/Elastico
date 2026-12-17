import { test } from 'node:test'
import * as assert from 'node:assert/strict'
import { fitBayesianAttackDefence } from './bayesian-attack-defence'
import type { HistoricalEloMatch } from './rolling-elo'

function makeTarget(): {
  fixtureId: string
  competitionCode: string
  forecastedAt: string
  kickoffAt: string
  homeTeamId: string
  awayTeamId: string
} {
  return {
    fixtureId: 'target',
    competitionCode: 'PL',
    forecastedAt: '2026-12-01T10:00:00.000Z',
    kickoffAt: '2026-12-01T15:00:00.000Z',
    homeTeamId: 'A',
    awayTeamId: 'B',
  }
}

function makeHistory(): HistoricalEloMatch[] {
  const matches: HistoricalEloMatch[] = []
  const start = Date.parse('2026-01-01T15:00:00.000Z')
  const teams = ['A', 'B', 'C', 'D']

  for (let index = 0; index < 120; index++) {
    const homeIndex = index % teams.length
    const awayIndex = (index + 1 + Math.floor(index / 4)) % teams.length
    const homeTeamId = teams[homeIndex]
    const awayTeamId = teams[awayIndex]
    if (homeTeamId === awayTeamId) continue

    const homeGoals = homeTeamId === 'A' ? 3 : homeTeamId === 'C' ? 0 : 1
    const awayGoals = awayTeamId === 'A' ? 2 : awayTeamId === 'B' ? 0 : 1
    const kickoff = new Date(start + index * 86_400_000)

    matches.push({
      fixtureId: `history-${index}`,
      competitionCode: 'PL',
      kickoffAt: kickoff,
      availableAt: new Date(kickoff.getTime() + 3 * 60 * 60 * 1000),
      homeTeamId,
      awayTeamId,
      homeGoals,
      awayGoals,
    })
  }

  return matches
}

test('fits a recency-weighted mean-field Gamma-Poisson model with finite posteriors', () => {
  const result = fitBayesianAttackDefence(makeHistory(), makeTarget())
  assert.equal(result.method, 'recency-weighted-gamma-poisson-mean-field-v1')
  assert.equal(result.status, 'candidate')
  assert.ok(result.trainingMatchCount >= 30)
  assert.ok(result.effectiveSampleWeight > 0)
  assert.ok(Number.isFinite(result.baseGoalRate) && result.baseGoalRate > 0)
  assert.ok(Number.isFinite(result.home.attack.mean) && result.home.attack.mean > 0)
  assert.ok(Number.isFinite(result.away.defensiveSusceptibility.mean) && result.away.defensiveSusceptibility.mean > 0)
  assert.ok(Number.isFinite(result.expectedGoals.home) && result.expectedGoals.home! > 0)
  assert.ok(Number.isFinite(result.expectedGoals.away) && result.expectedGoals.away! > 0)
  assert.ok(result.expectedGoals.homeParameterVariance! >= 0)
  assert.ok(result.expectedGoals.awayParameterVariance! >= 0)
})

test('strong scoring history raises attack posterior relative to a low-scoring team', () => {
  const history = makeHistory()
  const result = fitBayesianAttackDefence(history, makeTarget())
  const lowScoringTarget = { ...makeTarget(), homeTeamId: 'C', awayTeamId: 'D' }
  const lowScoring = fitBayesianAttackDefence(history, lowScoringTarget)

  assert.ok(result.home.attack.mean > lowScoring.home.attack.mean)
})

test('does not use results played or ingested after the forecast timestamp', () => {
  const history = makeHistory()
  const result = fitBayesianAttackDefence([
    ...history,
    {
      ...history[0],
      fixtureId: 'future-kickoff',
      kickoffAt: '2026-12-01T11:00:00.000Z',
      availableAt: '2026-12-01T13:00:00.000Z',
    },
    {
      ...history[1],
      fixtureId: 'late-ingestion',
      kickoffAt: '2026-11-01T11:00:00.000Z',
      availableAt: '2026-12-01T11:00:00.000Z',
    },
  ], makeTarget())

  assert.equal(result.diagnostics.excludedAfterForecastCount, 1)
  assert.equal(result.diagnostics.excludedUnavailableAtForecastCount, 1)
  assert.equal(result.trainingMatchCount, history.length)
})

test('shrinks sparse team strength toward the neutral prior and declines to forecast', () => {
  const history = makeHistory().filter(match =>
    match.homeTeamId === 'C' || match.awayTeamId === 'C',
  )
  const result = fitBayesianAttackDefence(history, makeTarget(), {
    minimumMatches: 20,
    minimumTeamMatches: 100,
  })

  assert.equal(result.status, 'insufficient-data')
  assert.equal(result.expectedGoals.home, null)
  assert.equal(result.expectedGoals.away, null)
  assert.ok(result.home.attack.mean > 0)
})

test('rejects future forecast time and duplicate records', () => {
  const history = makeHistory()
  assert.throws(
    () => fitBayesianAttackDefence(history, { ...makeTarget(), forecastedAt: makeTarget().kickoffAt }),
    /strictly before kickoff/,
  )
  assert.throws(
    () => fitBayesianAttackDefence([...history, history[0]], makeTarget()),
    /Duplicate historical fixtureId/,
  )
})
