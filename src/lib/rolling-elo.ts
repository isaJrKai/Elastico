/**
 * ELASTICO — Point-in-time rolling ELO baseline.
 *
 * Reconstructs team ratings from completed match results that were both:
 * 1) played before the forecast timestamp, and
 * 2) available in ELASTICO no later than that timestamp.
 *
 * This avoids using the current mutable Team.eloRating field as historical truth.
 * It is a transparent baseline, not a calibrated football probability model.
 */

export interface HistoricalEloMatch {
  fixtureId: string
  competitionCode: string
  kickoffAt: string | Date
  availableAt: string | Date
  homeTeamId: string
  awayTeamId: string
  homeGoals: number
  awayGoals: number
}

export interface RollingEloTarget {
  fixtureId: string
  competitionCode: string
  forecastedAt: string | Date
  kickoffAt: string | Date
  homeTeamId: string
  awayTeamId: string
}

export interface RollingEloOptions {
  initialRating?: number
  kFactor?: number
  homeAdvantagePoints?: number
}

export interface TeamEloState {
  teamId: string
  rating: number
  matchesUsed: number
}

export interface RollingEloResult {
  method: 'chronological-elo-v1'
  forecastedAt: string
  trainingMatchCount: number
  excludedAfterForecastCount: number
  excludedUnavailableAtForecastCount: number
  home: TeamEloState
  away: TeamEloState
}

function toTimestamp(value: string | Date, field: string): number {
  const time = value instanceof Date ? value.getTime() : Date.parse(value)
  if (!Number.isFinite(time)) throw new Error(`${field} must be a valid timestamp`)
  return time
}

function validateMatch(match: HistoricalEloMatch): void {
  if (!match.fixtureId.trim()) throw new Error('Historical fixtureId is required')
  if (!match.competitionCode.trim()) throw new Error('Historical competitionCode is required')
  if (!match.homeTeamId.trim() || !match.awayTeamId.trim()) {
    throw new Error('Historical homeTeamId and awayTeamId are required')
  }
  if (match.homeTeamId === match.awayTeamId) throw new Error('A team cannot play itself')
  if (!Number.isInteger(match.homeGoals) || match.homeGoals < 0
    || !Number.isInteger(match.awayGoals) || match.awayGoals < 0) {
    throw new Error('Historical goals must be non-negative integers')
  }
  toTimestamp(match.kickoffAt, 'Historical kickoffAt')
  toTimestamp(match.availableAt, 'Historical availableAt')
}

function validateTarget(target: RollingEloTarget): void {
  if (!target.fixtureId.trim() || !target.competitionCode.trim()) {
    throw new Error('Target fixtureId and competitionCode are required')
  }
  if (!target.homeTeamId.trim() || !target.awayTeamId.trim()) {
    throw new Error('Target homeTeamId and awayTeamId are required')
  }
  if (target.homeTeamId === target.awayTeamId) {
    throw new Error('Target home and away teams must be different')
  }
  const forecastedAt = toTimestamp(target.forecastedAt, 'forecastedAt')
  const kickoffAt = toTimestamp(target.kickoffAt, 'target kickoffAt')
  if (forecastedAt >= kickoffAt) {
    throw new Error('Pre-match ELO forecast must be strictly before kickoff')
  }
}

/**
 * Reconstruct ELO ratings using only same-competition results known by
 * forecastedAt. Matches are processed in kickoff order, with fixture ID as
 * a deterministic tie-breaker for simultaneous kickoffs.
 */
export function computeRollingElo(
  history: HistoricalEloMatch[],
  target: RollingEloTarget,
  options: RollingEloOptions = {},
): RollingEloResult {
  validateTarget(target)

  const initialRating = options.initialRating ?? 1500
  const kFactor = options.kFactor ?? 20
  const homeAdvantagePoints = options.homeAdvantagePoints ?? 65

  if (!Number.isFinite(initialRating) || initialRating < 500 || initialRating > 3000) {
    throw new Error('initialRating must be between 500 and 3000')
  }
  if (!Number.isFinite(kFactor) || kFactor <= 0 || kFactor > 100) {
    throw new Error('kFactor must be greater than 0 and at most 100')
  }
  if (!Number.isFinite(homeAdvantagePoints) || homeAdvantagePoints < 0 || homeAdvantagePoints > 300) {
    throw new Error('homeAdvantagePoints must be between 0 and 300')
  }

  for (const match of history) validateMatch(match)

  const forecastTime = toTimestamp(target.forecastedAt, 'forecastedAt')
  const seenFixtureIds = new Set<string>()
  for (const match of history) {
    if (seenFixtureIds.has(match.fixtureId)) {
      throw new Error(`Duplicate historical fixtureId: ${match.fixtureId}`)
    }
    seenFixtureIds.add(match.fixtureId)
  }

  let excludedAfterForecastCount = 0
  let excludedUnavailableAtForecastCount = 0

  const eligible = history.filter(match => {
    if (match.fixtureId === target.fixtureId) return false
    if (match.competitionCode !== target.competitionCode) return false

    const kickoffTime = toTimestamp(match.kickoffAt, 'Historical kickoffAt')
    const availableTime = toTimestamp(match.availableAt, 'Historical availableAt')

    if (kickoffTime >= forecastTime) {
      excludedAfterForecastCount++
      return false
    }
    if (availableTime > forecastTime) {
      excludedUnavailableAtForecastCount++
      return false
    }
    return true
  }).sort((a, b) => {
    const timeDelta = toTimestamp(a.kickoffAt, 'Historical kickoffAt')
      - toTimestamp(b.kickoffAt, 'Historical kickoffAt')
    return timeDelta || a.fixtureId.localeCompare(b.fixtureId)
  })

  const ratings = new Map<string, number>()
  const appearances = new Map<string, number>()
  const ratingFor = (teamId: string) => ratings.get(teamId) ?? initialRating

  for (const match of eligible) {
    const homeBefore = ratingFor(match.homeTeamId)
    const awayBefore = ratingFor(match.awayTeamId)

    const expectedHome = 1 / (
      1 + Math.pow(10, -((homeBefore + homeAdvantagePoints) - awayBefore) / 400)
    )
    const actualHome = match.homeGoals > match.awayGoals
      ? 1
      : match.homeGoals === match.awayGoals
        ? 0.5
        : 0

    ratings.set(match.homeTeamId, homeBefore + kFactor * (actualHome - expectedHome))
    ratings.set(match.awayTeamId, awayBefore + kFactor * ((1 - actualHome) - (1 - expectedHome)))
    appearances.set(match.homeTeamId, (appearances.get(match.homeTeamId) ?? 0) + 1)
    appearances.set(match.awayTeamId, (appearances.get(match.awayTeamId) ?? 0) + 1)
  }

  return {
    method: 'chronological-elo-v1',
    forecastedAt: new Date(forecastTime).toISOString(),
    trainingMatchCount: eligible.length,
    excludedAfterForecastCount,
    excludedUnavailableAtForecastCount,
    home: {
      teamId: target.homeTeamId,
      rating: ratingFor(target.homeTeamId),
      matchesUsed: appearances.get(target.homeTeamId) ?? 0,
    },
    away: {
      teamId: target.awayTeamId,
      rating: ratingFor(target.awayTeamId),
      matchesUsed: appearances.get(target.awayTeamId) ?? 0,
    },
  }
}
