import { test } from 'node:test'
import * as assert from 'node:assert/strict'
import { computeRollingElo, type HistoricalEloMatch, type RollingEloTarget } from './rolling-elo'

const target: RollingEloTarget = {
  fixtureId: 'target',
  competitionCode: 'PL',
  forecastedAt: '2026-10-01T10:00:00.000Z',
  kickoffAt: '2026-10-01T15:00:00.000Z',
  homeTeamId: 'A',
  awayTeamId: 'B',
}

function match(overrides: Partial<HistoricalEloMatch> = {}): HistoricalEloMatch {
  return {
    fixtureId: 'history-1',
    competitionCode: 'PL',
    kickoffAt: '2026-09-01T15:00:00.000Z',
    availableAt: '2026-09-01T18:00:00.000Z',
    homeTeamId: 'A',
    awayTeamId: 'B',
    homeGoals: 2,
    awayGoals: 0,
    ...overrides,
  }
}

test('starts with transparent priors and updates ratings from completed results', () => {
  const result = computeRollingElo([match()], target)
  assert.equal(result.method, 'chronological-elo-v1')
  assert.equal(result.trainingMatchCount, 1)
  assert.equal(result.home.matchesUsed, 1)
  assert.equal(result.away.matchesUsed, 1)
  assert.ok(result.home.rating > 1500)
  assert.ok(result.away.rating < 1500)
  assert.ok(Math.abs((result.home.rating + result.away.rating) - 3000) < 1e-10)
})

test('orders historical matches chronologically regardless of input order', () => {
  const first = match({ fixtureId: 'first', kickoffAt: '2026-08-01T15:00:00Z', homeTeamId: 'A', awayTeamId: 'C', homeGoals: 0, awayGoals: 1 })
  const second = match({ fixtureId: 'second', kickoffAt: '2026-09-01T15:00:00Z', homeTeamId: 'A', awayTeamId: 'B', homeGoals: 2, awayGoals: 0 })

  const forward = computeRollingElo([first, second], target)
  const reverse = computeRollingElo([second, first], target)
  assert.deepEqual(forward, reverse)
})

test('excludes results played after the forecast timestamp', () => {
  const result = computeRollingElo([
    match({ fixtureId: 'known' }),
    match({ fixtureId: 'future-kickoff', kickoffAt: '2026-10-01T11:00:00Z', availableAt: '2026-10-01T13:00:00Z' }),
  ], target)

  assert.equal(result.trainingMatchCount, 1)
  assert.equal(result.excludedAfterForecastCount, 1)
})

test('excludes results first ingested after the forecast timestamp', () => {
  const result = computeRollingElo([
    match({ fixtureId: 'known' }),
    match({ fixtureId: 'late-ingestion', kickoffAt: '2026-09-02T15:00:00Z', availableAt: '2026-10-01T11:00:00Z' }),
  ], target)

  assert.equal(result.trainingMatchCount, 1)
  assert.equal(result.excludedUnavailableAtForecastCount, 1)
})

test('uses only target competition and excludes the target fixture itself', () => {
  const result = computeRollingElo([
    match({ fixtureId: 'other-league', competitionCode: 'UCL' }),
    match({ fixtureId: 'target' }),
  ], target)

  assert.equal(result.trainingMatchCount, 0)
  assert.equal(result.home.rating, 1500)
})

test('draws update both ratings by equal and opposite amounts', () => {
  const result = computeRollingElo([
    match({ homeGoals: 1, awayGoals: 1 }),
  ], target)

  assert.ok(result.home.rating < 1500)
  assert.ok(result.away.rating > 1500)
  assert.ok(Math.abs((result.home.rating + result.away.rating) - 3000) < 1e-10)
})

test('rejects invalid or duplicate match records', () => {
  assert.throws(() => computeRollingElo([match(), match()], target), /Duplicate historical fixtureId/)
  assert.throws(() => computeRollingElo([match({ homeGoals: -1 })], target), /non-negative integers/)
})

test('rejects forecasts at or after kickoff', () => {
  assert.throws(
    () => computeRollingElo([], { ...target, forecastedAt: target.kickoffAt }),
    /strictly before kickoff/,
  )
})
