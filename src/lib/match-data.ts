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
  const isUpcoming = ['upcoming', 'scheduled', 'timed', 'status_scheduled', 'ns', 'not started'].includes(normalizedStatus)
  if (isUpcoming) return { home: null, away: null }
  return { home: parseOptionalScore(homeValue), away: parseOptionalScore(awayValue) }
}