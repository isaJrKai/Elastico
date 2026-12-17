import type { PrismaClient } from '@prisma/client'
import { computeRollingElo, type HistoricalEloMatch } from '@/lib/rolling-elo'
import {
  fitBayesianAttackDefence,
  type BayesianAttackDefenceResult,
} from '@/lib/bayesian-attack-defence'

export interface ForecastFeature {
  value: number | null
  truthClass: 'REAL' | 'DERIVED' | 'MISSING'
  source: string | null
  observedAt: string | null
  sampleSize: number | null
  reason?: string
}

export interface ForecastOdds {
  decimal: { home: number; draw: number; away: number }
  marginAdjusted: { home: number; draw: number; away: number }
  bookmaker: string | null
  source: string
  capturedAt: string
}

export interface PreMatchForecastContext {
  status: 'ready' | 'unavailable'
  asOf: string
  match: {
    id: string
    source: string
    sourceId: string | null
    competition: string
    competitionCode: string
    season: string | null
    kickoffAt: string
  }
  home: {
    teamId: string
    name: string
    xgPerGame: ForecastFeature
    xgaPerGame: ForecastFeature
    goalsConcededPerGame: ForecastFeature
    elo: ForecastFeature
  }
  away: {
    teamId: string
    name: string
    xgPerGame: ForecastFeature
    xgaPerGame: ForecastFeature
    goalsConcededPerGame: ForecastFeature
    elo: ForecastFeature
  }
  odds: ForecastOdds | null
  bayesianStrength: BayesianAttackDefenceResult | null
  bayesianStrengthReason: string | null
  history: {
    source: string
    competitionCode: string
    matchesExamined: number
    matchesUsedForElo: number
    excludedAfterForecast: number
    excludedUnavailableAtForecast: number
    sampleWindow: number
  }
  missing: string[]
}

/** A team history rate derived only from completed results available by the cutoff. */
export function deriveRecentGoalsConceded(
  history: HistoricalEloMatch[],
  teamId: string,
  options: { window?: number; minimumMatches?: number } = {},
): { value: number | null; sampleSize: number; observedAt: Date | null } {
  const window = options.window ?? 10
  const minimumMatches = options.minimumMatches ?? 5
  if (!Number.isInteger(window) || window < 1 || window > 50) {
    throw new Error('window must be an integer between 1 and 50')
  }
  if (!Number.isInteger(minimumMatches) || minimumMatches < 1 || minimumMatches > window) {
    throw new Error('minimumMatches must be between 1 and window')
  }

  const matches = history
    .filter(match => match.homeTeamId === teamId || match.awayTeamId === teamId)
    .sort((a, b) => {
      const aTime = a.kickoffAt instanceof Date ? a.kickoffAt.getTime() : Date.parse(a.kickoffAt)
      const bTime = b.kickoffAt instanceof Date ? b.kickoffAt.getTime() : Date.parse(b.kickoffAt)
      return bTime - aTime || b.fixtureId.localeCompare(a.fixtureId)
    })
    .slice(0, window)

  if (matches.length < minimumMatches) {
    return { value: null, sampleSize: matches.length, observedAt: null }
  }

  let goalsConceded = 0
  let newestAvailableAt: Date | null = null

  for (const match of matches) {
    goalsConceded += match.homeTeamId === teamId ? match.awayGoals : match.homeGoals
    const availableAt = match.availableAt instanceof Date ? match.availableAt : new Date(match.availableAt)
    if (!newestAvailableAt || availableAt > newestAvailableAt) newestAvailableAt = availableAt
  }

  return {
    value: goalsConceded / matches.length,
    sampleSize: matches.length,
    observedAt: newestAvailableAt,
  }
}

/** Proportional de-vig for decimal 1X2 odds; output is a normalized baseline. */
export function removeThreeWayOverround(
  odds: { home: number; draw: number; away: number },
): { home: number; draw: number; away: number; overround: number } | null {
  const values = [odds.home, odds.draw, odds.away]
  if (!values.every(value => Number.isFinite(value) && value > 1.01 && value <= 1000)) {
    return null
  }

  const raw = {
    home: 1 / odds.home,
    draw: 1 / odds.draw,
    away: 1 / odds.away,
  }
  const overround = raw.home + raw.draw + raw.away
  if (!Number.isFinite(overround) || overround <= 0) return null

  return {
    home: raw.home / overround,
    draw: raw.draw / overround,
    away: raw.away / overround,
    overround,
  }
}

function missingFeature(reason: string): ForecastFeature {
  return { value: null, truthClass: 'MISSING', source: null, observedAt: null, sampleSize: null, reason }
}

function derivedFeature(value: number, source: string, observedAt: Date, sampleSize: number): ForecastFeature {
  return {
    value,
    truthClass: 'DERIVED',
    source,
    observedAt: observedAt.toISOString(),
    sampleSize,
  }
}

function latestSupportedAnalytics(
  rows: Array<{
    teamId: string | null
    canonicalTeamId: string | null
    source: string
    xgPerGame: number | null
    xgaPerGame: number | null
    truthClass: string
    dataFreshness: string | null
    syncedAt: Date
  }>,
  teamId: string,
  canonicalTeamId: string | null,
): (typeof rows)[number] | null {
  return rows.find(row => {
    const identityMatches = row.teamId === teamId
      || (canonicalTeamId !== null && row.canonicalTeamId === canonicalTeamId)
    return identityMatches
      && row.source === 'understat'
      && (row.truthClass === 'REAL' || row.truthClass === 'DERIVED')
      && row.dataFreshness !== null
      && ['FRESH', 'CURRENT', 'SEASON'].includes(row.dataFreshness)
      && row.xgPerGame !== null
      && row.xgaPerGame !== null
      && Number.isFinite(row.xgPerGame)
      && Number.isFinite(row.xgaPerGame)
      && row.xgPerGame >= 0
      && row.xgaPerGame >= 0
  }) ?? null
}

/**
 * Loads a pre-match context from the existing PostgreSQL data model.
 *
 * It is intentionally fail-closed: if an xG, goals-conceded or point-in-time
 * ELO input is not supportable, the caller receives status=unavailable and
 * explicit missing reasons instead of synthetic defaults.
 *
 * This function is read-only. It does not write snapshots or change team ratings.
 */
export async function loadPreMatchForecastContext(
  prisma: PrismaClient,
  matchId: string,
  forecastedAt: Date = new Date(),
): Promise<PreMatchForecastContext> {
  if (!matchId.trim()) throw new Error('matchId is required')
  if (!Number.isFinite(forecastedAt.getTime())) throw new Error('forecastedAt must be a valid date')

  const target = await prisma.match.findUnique({
    where: { id: matchId },
    include: {
      homeTeam: true,
      awayTeam: true,
    },
  })

  if (!target || !target.date) {
    throw new Error('Match was not found or does not have a kickoff timestamp')
  }

  if (forecastedAt.getTime() >= target.date.getTime()) {
    throw new Error('Pre-match context can only be built before kickoff')
  }

  const competitionCode = target.competitionCode
  const source = target.source
  const homeTeam = target.homeTeam
  const awayTeam = target.awayTeam
  const missing: string[] = []

  const emptyBase = {
    asOf: forecastedAt.toISOString(),
    match: {
      id: target.id,
      source,
      sourceId: target.sourceId,
      competition: target.competition,
      competitionCode: competitionCode ?? '',
      season: target.season,
      kickoffAt: target.date.toISOString(),
    },
    history: {
      source,
      competitionCode: competitionCode ?? '',
      matchesExamined: 0,
      matchesUsedForElo: 0,
      excludedAfterForecast: 0,
      excludedUnavailableAtForecast: 0,
      sampleWindow: 10,
    },
  }

  if (!competitionCode || !['espn', 'api-sports'].includes(source)
    || homeTeam.source !== source || awayTeam.source !== source) {
    missing.push('The fixture lacks a consistent supported provider identity and competition code.')
  }

  if (missing.length > 0) {
    return {
      status: 'unavailable',
      ...emptyBase,
      home: {
        teamId: homeTeam.id, name: homeTeam.name,
        xgPerGame: missingFeature('Provider/competition identity is unresolved.'),
        xgaPerGame: missingFeature('Provider/competition identity is unresolved.'),
        goalsConcededPerGame: missingFeature('Provider/competition identity is unresolved.'),
        elo: missingFeature('Provider/competition identity is unresolved.'),
      },
      away: {
        teamId: awayTeam.id, name: awayTeam.name,
        xgPerGame: missingFeature('Provider/competition identity is unresolved.'),
        xgaPerGame: missingFeature('Provider/competition identity is unresolved.'),
        goalsConcededPerGame: missingFeature('Provider/competition identity is unresolved.'),
        elo: missingFeature('Provider/competition identity is unresolved.'),
      },
      odds: null,
      bayesianStrength: null,
      bayesianStrengthReason: 'The fixture provider identity or competition could not be verified.',
      missing,
    }
  }

  // The identity guard above returns when competitionCode is null.
  const resolvedCompetitionCode = competitionCode!

  const historicalRows = await prisma.match.findMany({
    where: {
      source,
      competitionCode: resolvedCompetitionCode,
      status: 'finished',
      date: { lt: forecastedAt },
      lastSyncedAt: { lte: forecastedAt },
    },
    select: {
      id: true,
      date: true,
      lastSyncedAt: true,
      homeTeamId: true,
      awayTeamId: true,
      homeScore: true,
      awayScore: true,
    },
    orderBy: { date: 'desc' },
    take: 5001,
  })

  const historyTooLarge = historicalRows.length > 5000
  const historyRows = historyTooLarge ? historicalRows.slice(0, 5000) : historicalRows

  const history: HistoricalEloMatch[] = historyRows
    .filter(row => row.date !== null)
    .map(row => ({
      fixtureId: row.id,
      competitionCode: resolvedCompetitionCode,
      kickoffAt: row.date!,
      availableAt: row.lastSyncedAt,
      homeTeamId: row.homeTeamId,
      awayTeamId: row.awayTeamId,
      homeGoals: row.homeScore,
      awayGoals: row.awayScore,
    }))

  let bayesianStrength: BayesianAttackDefenceResult | null = null
  let bayesianStrengthReason: string | null = null
  try {
    bayesianStrength = fitBayesianAttackDefence(history, {
      fixtureId: target.id,
      competitionCode: resolvedCompetitionCode,
      forecastedAt,
      kickoffAt: target.date,
      homeTeamId: homeTeam.id,
      awayTeamId: awayTeam.id,
    })
    if (bayesianStrength.status === 'insufficient-data') {
      bayesianStrengthReason = 'Insufficient completed historical matches for both teams and the selected competition.'
    }
  } catch (error) {
    bayesianStrengthReason = error instanceof Error
      ? error.message
      : 'Bayesian attack/defence fit unavailable.'
  }

  const homeGoalsConceded = deriveRecentGoalsConceded(history, homeTeam.id)
  const awayGoalsConceded = deriveRecentGoalsConceded(history, awayTeam.id)

  const rollingElo = historyTooLarge
    ? null
    : computeRollingElo(history, {
        fixtureId: target.id,
        competitionCode: resolvedCompetitionCode,
        forecastedAt,
        kickoffAt: target.date,
        homeTeamId: homeTeam.id,
        awayTeamId: awayTeam.id,
      })

  const homeSourceIdentity = await prisma.sourceIdentity.findUnique({
    where: {
      source_externalId: {
        source: homeTeam.source,
        externalId: homeTeam.sourceId || homeTeam.externalId || homeTeam.id,
      },
    },
    select: { canonicalTeamId: true },
  })
  const awaySourceIdentity = await prisma.sourceIdentity.findUnique({
    where: {
      source_externalId: {
        source: awayTeam.source,
        externalId: awayTeam.sourceId || awayTeam.externalId || awayTeam.id,
      },
    },
    select: { canonicalTeamId: true },
  })

  const canonicalIds = [
    homeSourceIdentity?.canonicalTeamId,
    awaySourceIdentity?.canonicalTeamId,
  ].filter((id): id is string => Boolean(id))

  const analyticRows = await prisma.teamAnalytic.findMany({
    where: {
      OR: [
        { teamId: { in: [homeTeam.id, awayTeam.id] } },
        ...(canonicalIds.length > 0 ? [{ canonicalTeamId: { in: canonicalIds } }] : []),
      ],
      source: 'understat',
      // Never silently fall back to an unrelated season if the fixture season is missing.
      season: target.season || '__missing_season__',
      truthClass: { in: ['REAL', 'DERIVED'] },
      syncedAt: { lte: forecastedAt },
      leagueCode: resolvedCompetitionCode,
    },
    select: {
      teamId: true,
      canonicalTeamId: true,
      source: true,
      xgPerGame: true,
      xgaPerGame: true,
      truthClass: true,
      dataFreshness: true,
      syncedAt: true,
    },
    orderBy: { syncedAt: 'desc' },
    take: 50,
  })

  const homeAnalytics = latestSupportedAnalytics(
    analyticRows, homeTeam.id, homeSourceIdentity?.canonicalTeamId ?? null,
  )
  const awayAnalytics = latestSupportedAnalytics(
    analyticRows, awayTeam.id, awaySourceIdentity?.canonicalTeamId ?? null,
  )

  const makeXgFeatures = (row: typeof homeAnalytics): {
    xgPerGame: ForecastFeature
    xgaPerGame: ForecastFeature
  } => {
    if (!row || row.xgPerGame === null || row.xgaPerGame === null) {
      const reason = 'No non-stale, provenance-tagged Understat xG/xGA record for the fixture season was available by the forecast timestamp.'
      return { xgPerGame: missingFeature(reason), xgaPerGame: missingFeature(reason) }
    }
    const feature = (value: number): ForecastFeature => ({
      value,
      truthClass: row.truthClass as 'REAL' | 'DERIVED',
      source: row.source,
      observedAt: row.syncedAt.toISOString(),
      // TeamAnalytic does not persist the number of matches used to form this mean.
      sampleSize: null,
    })
    return {
      xgPerGame: feature(row.xgPerGame),
      xgaPerGame: feature(row.xgaPerGame),
    }
  }

  const makeGoalsFeature = (
    result: ReturnType<typeof deriveRecentGoalsConceded>,
    side: 'home' | 'away',
  ): ForecastFeature => {
    if (result.value === null || result.observedAt === null) {
      return missingFeature(`Fewer than five finished, point-in-time results were available for the ${side} team.`)
    }
    return derivedFeature(result.value, `${source}:finished-match-results`, result.observedAt, result.sampleSize)
  }

  const makeEloFeature = (
    team: 'home' | 'away',
  ): ForecastFeature => {
    if (!rollingElo || rollingElo[team].matchesUsed === 0) {
      return missingFeature(historyTooLarge
        ? 'Historical result volume exceeded the safe reconstruction limit.'
        : 'No eligible completed results were available to reconstruct this team rating.')
    }
    const teamId = team === 'home' ? homeTeam.id : awayTeam.id
    const latestTeamAvailability = history
      .filter(row => row.homeTeamId === teamId || row.awayTeamId === teamId)
      .reduce((latest, row) => {
        const available = row.availableAt instanceof Date
          ? row.availableAt.getTime()
          : Date.parse(row.availableAt)
        return Math.max(latest, available)
      }, 0)

    return derivedFeature(
      rollingElo[team].rating,
      'chronological-elo-v1',
      new Date(latestTeamAvailability),
      rollingElo[team].matchesUsed,
    )
  }

  const homeXgFeatures = makeXgFeatures(homeAnalytics)
  const awayXgFeatures = makeXgFeatures(awayAnalytics)
  const home = {
    teamId: homeTeam.id,
    name: homeTeam.name,
    ...homeXgFeatures,
    goalsConcededPerGame: makeGoalsFeature(homeGoalsConceded, 'home'),
    elo: makeEloFeature('home'),
  }
  const away = {
    teamId: awayTeam.id,
    name: awayTeam.name,
    ...awayXgFeatures,
    goalsConcededPerGame: makeGoalsFeature(awayGoalsConceded, 'away'),
    elo: makeEloFeature('away'),
  }

  const featureSets: Array<{
    side: 'home' | 'away'
    features: Record<string, ForecastFeature>
  }> = [
    {
      side: 'home',
      features: {
        xgPerGame: home.xgPerGame,
        xgaPerGame: home.xgaPerGame,
        goalsConcededPerGame: home.goalsConcededPerGame,
        elo: home.elo,
      },
    },
    {
      side: 'away',
      features: {
        xgPerGame: away.xgPerGame,
        xgaPerGame: away.xgaPerGame,
        goalsConcededPerGame: away.goalsConcededPerGame,
        elo: away.elo,
      },
    },
  ]

  for (const { side, features } of featureSets) {
    for (const [featureName, feature] of Object.entries(features)) {
      if (feature.value === null) {
        missing.push(`${side}.${featureName}: ${feature.reason || 'Unavailable'}`)
      }
    }
  }

  const kickoffMs = target.date.getTime()
  const oddsRows = await prisma.oddsSnapshot.findMany({
    where: {
      homeTeam: { equals: homeTeam.name, mode: 'insensitive' },
      awayTeam: { equals: awayTeam.name, mode: 'insensitive' },
      commenceTime: {
        gte: new Date(kickoffMs - 12 * 60 * 60 * 1000),
        lte: new Date(kickoffMs + 12 * 60 * 60 * 1000),
      },
      fetchedAt: { lte: forecastedAt },
      source: { notIn: ['unknown', 'seed', 'demo'] },
    },
    orderBy: { fetchedAt: 'desc' },
    take: 20,
  })

  const market = oddsRows.find(row =>
    row.homeWinOdds !== null && row.drawOdds !== null && row.awayWinOdds !== null
    && removeThreeWayOverround({
      home: row.homeWinOdds,
      draw: row.drawOdds,
      away: row.awayWinOdds,
    }) !== null
  )

  const odds = market && market.commenceTime
    ? (() => {
        const decimal = {
          home: market.homeWinOdds!,
          draw: market.drawOdds!,
          away: market.awayWinOdds!,
        }
        const normalized = removeThreeWayOverround(decimal)!
        return {
          decimal,
          marginAdjusted: {
            home: normalized.home,
            draw: normalized.draw,
            away: normalized.away,
          },
          bookmaker: market.bookmaker,
          source: market.source,
          capturedAt: market.fetchedAt.toISOString(),
        }
      })()
    : null

  return {
    status: missing.length === 0 ? 'ready' : 'unavailable',
    ...emptyBase,
    home,
    away,
    odds,
    bayesianStrength,
    bayesianStrengthReason,
    history: {
      ...emptyBase.history,
      matchesExamined: historicalRows.length,
      matchesUsedForElo: rollingElo?.trainingMatchCount ?? 0,
      excludedAfterForecast: rollingElo?.excludedAfterForecastCount ?? 0,
      excludedUnavailableAtForecast: rollingElo?.excludedUnavailableAtForecastCount ?? 0,
    },
    missing,
  }
}
