import assert from 'node:assert/strict'
import test from 'node:test'
import { rateLimit } from './rate-limit'

test('rateLimit allows requests up to the configured limit', () => {
  const key = `test:limit:${Date.now()}:${Math.random()}`
  assert.equal(rateLimit(key, 2, 60_000).allowed, true)
  assert.equal(rateLimit(key, 2, 60_000).allowed, true)

  const blocked = rateLimit(key, 2, 60_000)
  assert.equal(blocked.allowed, false)
  assert.ok(blocked.retryAfterMs > 0)
})

test('rateLimit isolates different identifiers', () => {
  const keyA = `test:a:${Date.now()}:${Math.random()}`
  const keyB = `test:b:${Date.now()}:${Math.random()}`

  assert.equal(rateLimit(keyA, 1, 60_000).allowed, true)
  assert.equal(rateLimit(keyA, 1, 60_000).allowed, false)
  assert.equal(rateLimit(keyB, 1, 60_000).allowed, true)
})
