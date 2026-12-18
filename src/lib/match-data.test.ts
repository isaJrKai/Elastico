import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeMatchScores, parseOptionalScore } from './match-data'

test('missing and malformed provider scores remain unavailable', () => {
  assert.equal(parseOptionalScore(null), null)
  assert.equal(parseOptionalScore(undefined), null)
  assert.equal(parseOptionalScore(''), null)
  assert.equal(parseOptionalScore('not-a-score'), null)
})

test('numeric provider scores are preserved', () => {
  assert.equal(parseOptionalScore(0), 0)
  assert.equal(parseOptionalScore('2'), 2)
})

test('scheduled fixtures do not display database or provider default 0-0 scores', () => {
  assert.deepEqual(normalizeMatchScores(0, 0, 'upcoming'), { home: null, away: null })
  assert.deepEqual(normalizeMatchScores('0', '0', 'STATUS_SCHEDULED'), { home: null, away: null })
})

test('unplayed postponed fixtures do not expose default 0-0 scores', () => {
  assert.deepEqual(normalizeMatchScores(0, 0, 'postponed'), { home: null, away: null })
  assert.deepEqual(normalizeMatchScores(1, 0, 'suspended'), { home: 1, away: 0 })
})

test('real 0-0 scores are preserved for live and finished matches', () => {
  assert.deepEqual(normalizeMatchScores(0, 0, 'live'), { home: 0, away: 0 })
  assert.deepEqual(normalizeMatchScores(0, 0, 'finished'), { home: 0, away: 0 })
})

test('partial score data is preserved without inventing the missing side', () => {
  assert.deepEqual(normalizeMatchScores(1, null, 'live'), { home: 1, away: null })
})