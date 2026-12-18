import test from 'node:test'
import assert from 'node:assert/strict'
import { isStandingsFresh, STANDINGS_MAX_AGE_MS } from './standings-freshness'

test('standings synced within six hours are fresh', () => {
  const now = Date.now()
  assert.equal(isStandingsFresh(new Date(now - 60 * 60 * 1000), now), true)
})

test('standings older than six hours are stale', () => {
  const now = Date.now()
  assert.equal(isStandingsFresh(new Date(now - STANDINGS_MAX_AGE_MS - 1), now), false)
})

test('missing or invalid sync timestamps are stale', () => {
  assert.equal(isStandingsFresh(null), false)
  assert.equal(isStandingsFresh(undefined), false)
  assert.equal(isStandingsFresh('not-a-date'), false)
})

test('small clock skew is tolerated but large future timestamps are rejected', () => {
  const now = Date.now()
  assert.equal(isStandingsFresh(new Date(now + 60 * 1000), now), true)
  assert.equal(isStandingsFresh(new Date(now + 10 * 60 * 1000), now), false)
})