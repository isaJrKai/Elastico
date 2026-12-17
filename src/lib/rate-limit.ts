const attempts = new Map<string, { count: number; resetAt: number }>()
const WINDOW_MS = 60_000
const MAX_ATTEMPTS = 10
const MAX_ENTRIES = 10_000
const CLEANUP_INTERVAL = 128

let callsSinceCleanup = 0

/**
 * Best-effort process-local abuse guard. Serverless instances are isolated;
 * this must not be treated as a distributed quota. No module-level timer is
 * created, so this module cannot keep a function invocation alive.
 */
export function rateLimit(
  identifier: string,
  max: number = MAX_ATTEMPTS,
  windowMs: number = WINDOW_MS,
): { allowed: boolean; retryAfterMs: number } {
  const now = Date.now()
  const key = identifier.slice(0, 200)
  const safeMax = Math.max(1, Math.floor(max))
  const safeWindow = Math.max(1, Math.floor(windowMs))

  callsSinceCleanup += 1
  if (callsSinceCleanup >= CLEANUP_INTERVAL || attempts.size >= MAX_ENTRIES) {
    callsSinceCleanup = 0
    for (const [entryKey, value] of attempts) {
      if (now >= value.resetAt) attempts.delete(entryKey)
    }
  }

  const entry = attempts.get(key)
  if (!entry || now >= entry.resetAt) {
    if (attempts.size >= MAX_ENTRIES) {
      const oldestKey = attempts.keys().next().value
      if (oldestKey !== undefined) attempts.delete(oldestKey)
    }
    attempts.set(key, { count: 1, resetAt: now + safeWindow })
    return { allowed: true, retryAfterMs: 0 }
  }

  if (entry.count >= safeMax) {
    return { allowed: false, retryAfterMs: Math.max(0, entry.resetAt - now) }
  }

  entry.count += 1
  return { allowed: true, retryAfterMs: 0 }
}
