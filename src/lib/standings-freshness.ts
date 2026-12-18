export const STANDINGS_MAX_AGE_MS = 6 * 60 * 60 * 1000
const CLOCK_SKEW_TOLERANCE_MS = 5 * 60 * 1000

export function isStandingsFresh(lastSyncedAt: Date | string | null | undefined, now = Date.now()): boolean {
  if (!lastSyncedAt) return false
  const timestamp = lastSyncedAt instanceof Date ? lastSyncedAt.getTime() : new Date(lastSyncedAt).getTime()
  if (!Number.isFinite(timestamp)) return false
  const age = now - timestamp
  return age >= -CLOCK_SKEW_TOLERANCE_MS && age <= STANDINGS_MAX_AGE_MS
}