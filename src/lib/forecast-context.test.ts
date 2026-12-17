import { test } from 'node:test'
import * as assert from 'node:assert/strict'
import {
  deriveRecentGoalsConceded,
  removeThreeWayOverround,
} from './forecast-context'
import type { HistoricalEloMatch } from './rolling-elo'

function match(overrides: Partial<HistoricalEloMatch> = {}): HistoricalEloMatch {
  return {
    fixtureId: 'fixture-1',
    competitionCode: 'PL',
    kickoffAt: '2026-08-01T15:00:00.000Z',
    availableAt: '2026-08-01T18:00:00.000Z',
    homeTeamId: 'home',
    awayTeamId: 'away',
    homeGoals: 2,
    awayGoals: 1,
    ...overrides,
  }
}

test('derives goals conceded from the team perspective, home and away', () => {
  const history = [
    match({ fixtureId: 'home-view', homeTeamId: 'A', awayTeamId: 'B', homeGoals: 2, awayGoals: 1 }),
    match({ fixtureId: 'away-view', homeTeamId: 'C', awayTeamId: 'A', homeGoals: 3, awayGoals: 0 }),
    match({ fixtureId: 'home-view-2', homeTeamId: 'A', awayTeamId: 'D', homeGoals: 1, awayGoals: 2 }),
    match({ fixtureId: 'away-view-2', homeTeamId: 'E', awayTeamId: 'A', homeGoals: 0, awayGoals: 1 }),
    match({ fixtureId: 'home-view-3', homeTeamId: 'A', awayTeamId: 'F', homeGoals: 3, awayGoals: 2 }),
  ]

  const result = deriveRecentGoalsConceded(history, 'A', { window: 5, minimumMatches: 5 })
  assert.equal(result.sampleSize, 5)
  assert.ok(Math.abs((result.value ?? 0) - 1.6) < 1e-12)
  assert.ok(result.observedAt instanceof Date)
})

test('withholds a goals-conceded rate when fewer than five matches exist', () => {
  const result = deriveRecentGoalsConceded(
    [match(), match({ fixtureId: 'fixture-2' }), match({ fixtureId: 'fixture-3' })],
    'home',
  )
  assert.equal(result.value, null)
  assert.equal(result.sampleSize, 3)
  assert.equal(result.observedAt, null)
})

test('removes the bookmaker overround and returns a normalized 1X2 distribution', () => {
  const result = removeThreeWayOverround({ home: 2, draw: 3, away: 4 })
  assert.ok(result)
  assert.ok(Math.abs(result.home + result.draw + result.away - 1) < 1e-12)
  assert.ok(Math.abs(result.overround - (1 / 2 + 1 / 3 + 1 / 4)) < 1e-12)
})

test('rejects implausible or incomplete decimal odds', () => {
  assert.equal(removeThreeWayOverround({ home: 1, draw: 3, away: 4 }), null)
  assert.equal(removeThreeWayOverround({ home: 2, draw: Number.NaN, away: 4 }), null)
})
