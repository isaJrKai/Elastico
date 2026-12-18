export function parseOptionalScore(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = typeof value === 'number' ? value : Number.parseInt(String(value), 10)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null
}

export function normalizeMatchScores(
  homeValue: unknown,
  awayValue: unknown,
  status: string | null | undefined,
): { home: number | null; away: number | null } {
  const normalizedStatus = (status || '').toLowerCase()
  const home = parseOptionalScore(homeValue)
  const away = parseOptionalScore(awayValue)
  const isUpcoming = ['upcoming', 'scheduled', 'timed', 'status_scheduled', 'ns', 'not started'].includes(normalizedStatus)
  const isUnplayedCancelledFixture = ['postponed', 'cancelled', 'suspended', 'abandoned'].includes(normalizedStatus) && home === 0 && away === 0
  if (isUpcoming || isUnplayedCancelledFixture) return { home: null, away: null }
  return { home, away }
}