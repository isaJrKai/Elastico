export const TEAM_STATS_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

export function isTeamStatsFresh(lastSyncedAt: Date | string | null | undefined, now = Date.now()): boolean {
  if (!lastSyncedAt) return false
  const timestamp = lastSyncedAt instanceof Date ? lastSyncedAt.getTime() : new Date(lastSyncedAt).getTime()
  if (!Number.isFinite(timestamp)) return false
  const age = now - timestamp
  return age >= -5 * 60 * 1000 && age <= TEAM_STATS_MAX_AGE_MS
}