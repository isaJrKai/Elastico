const attempts = new Map<string, { count: number; resetAt: number }>()
const WINDOW_MS = 60_000
const MAX_ATTEMPTS = 10
const MAX_ENTRIES = 10_000
const CLEANUP_INTERVAL = 128

let callsSinceCleanup = 0

/**
 * Best-effort, process-local rate limiter.
 *
 * This deliberately has no module-level timer: timers can keep serverless
 * instances alive after a request has completed. Because serverless instances
 * are not shared, this limiter is a local abuse guard, not a distributed quota.
 * Use shared storage for limits that must be consistent across instances.
 */
export function rateLimit(
  identifier: string,
  max: number = MAX_ATTEMPTS,
  windowMs: number = WINDOW_MS,
): { allowed: boolean; retryAfterMs: number } {
  const now = Date.now()
  const safeIdentifier = identifier.slice(0, 200)
  const safeMax = Math.max(1, Math.floor(max))
  const safeWindow = Math.max(1, Math.floor(windowMs))

  callsSinceCleanup += 1
  if (callsSinceCleanup >= CLEANUP_INTERVAL || attempts.size >= MAX_ENTRIES) {
    callsSinceCleanup = 0
    for (const [key, value] of attempts) {
      if (now >= value.resetAt) attempts.delete(key)
    }
  }

  const entry = attempts.get(safeIdentifier)
  if (!entry || now >= entry.resetAt) {
    if (attempts.size >= MAX_ENTRIES) {
      const oldestKey = attempts.keys().next().value
      if (oldestKey !== undefined) attempts.delete(oldestKey)
    }
    attempts.set(safeIdentifier, { count: 1, resetAt: now + safeWindow })
    return { allowed: true, retryAfterMs: 0 }
  }

  if (entry.count >= safeMax) {
    return { allowed: false, retryAfterMs: Math.max(0, entry.resetAt - now) }
  }

  entry.count += 1
  return { allowed: true, retryAfterMs: 0 }
}
