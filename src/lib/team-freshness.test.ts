import test from 'node:test'
import assert from 'node:assert/strict'
import { isTeamStatsFresh, TEAM_STATS_MAX_AGE_MS } from './team-freshness'

test('team statistics synchronized within seven days are fresh', () => {
  const now = Date.now()
  assert.equal(isTeamStatsFresh(new Date(now - 24 * 60 * 60 * 1000), now), true)
})

test('team statistics older than seven days are stale', () => {
  const now = Date.now()
  assert.equal(isTeamStatsFresh(new Date(now - TEAM_STATS_MAX_AGE_MS - 1), now), false)
})

test('missing and invalid team sync timestamps are stale', () => {
  assert.equal(isTeamStatsFresh(null), false)
  assert.equal(isTeamStatsFresh(undefined), false)
  assert.equal(isTeamStatsFresh('not-a-date'), false)
})