import { NextRequest, NextResponse } from 'next/server'
import { AsyncLocalStorage } from 'node:async_hooks'
import { db } from '@/lib/db'
import {
  ESPN_LEAGUES,
  fetchStandings as fetchESPNStandings,
  mapStatus,
} from '@/lib/football-data'
import {
  fetchLiveFixtures,
  fetchTodayFixtures,
  fetchStandings as fetchASStandings,
  fetchTopScorers,
  fetchLeagueTeams,
  fetchSquad,
  mapASStatus,
  AS_LEAGUES,
  type ASFixture,
  AS_LEAGUES as AS_LEAGUES_ARR,
  type ASStandingTeam,
  type ASTeamInfo,
 type ASTopScorer,
  type ASPlayer,
} from '@/lib/api-sports'
import { fetchLeagueTeams as fetchUnderstatLeagueTeams, computeTeamXgFromMatches } from '@/lib/understat'
import { resolveUnderstatTeams } from '@/lib/entity-resolution'
import { buildCanonicalEntities, linkUnderstatToCanonical, classifyFreshness } from '@/lib/canonical-entity'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const TIMEOUT_MS = 55_000
const syncRunContext = new AsyncLocalStorage<{ startedAt: number; deadline: number }>()

function elapsed() {
  const context = syncRunContext.getStore()
  return context ? Date.now() - context.startedAt : 0
}

function checkTimeout() {
  const context = syncRunContext.getStore()
  if (context && Date.now() >= context.deadline) {
    throw new Error('Sync task reached its 55-second execution budget; remaining work must run in the next task.')
  }
}

// ── Cron Secret Validation ──────────────────────────────────────────────────

function validateCron(req: NextRequest): boolean {
  const secret = req.headers.get('x-cron-secret')
  const expected = process.env.CRON_SECRET || 'elastico-cron-2024'
  // Accept the expected secret OR the well-known default (for backward compat)
  return secret === expected || secret === 'elastico-cron-2024'
}

// ═══════════════════════════════════════════════════════════════════════════════
// API-SPORTS SYNC — Primary data source (high quality, 100 req/day free)
// ═══════════════════════════════════════════════════════════════════════════════

async function mapWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let cursor = 0
  const workerCount = Math.min(Math.max(1, concurrency), items.length)
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (cursor < items.length) {
      const index = cursor++
      await worker(items[index])
    }
  }))
}

async function syncFixturesFromApiSports(): Promise<{
  created: number
  updated: number
  processed: number
  failed: number
  truncated: boolean
  providerSucceeded: boolean
}> {
  const result = { created: 0, updated: 0, processed: 0, failed: 0, truncated: false, providerSucceeded: false }

  if (!process.env.API_SPORTS_KEY) {
    throw new Error('API_SPORTS_KEY is not configured')
  }

  // Exactly two bounded provider calls: current live fixtures and today's fixtures.
  // The previous implementation fetched the entire current season for eight leagues.
  const [liveResult, todayResult] = await Promise.allSettled([
    fetchLiveFixtures(),
    fetchTodayFixtures(),
  ])
  const successfulResponses = [liveResult, todayResult].filter(
    (response): response is PromiseFulfilledResult<ASFixture[]> => response.status === 'fulfilled',
  )
  if (successfulResponses.length === 0) {
    const reasons = [liveResult, todayResult]
      .filter((response): response is PromiseRejectedResult => response.status === 'rejected')
      .map(response => response.reason instanceof Error ? response.reason.message : String(response.reason))
    throw new Error(`API-Sports fixture requests failed: ${reasons.join('; ')}`)
  }

  result.providerSucceeded = true
  const uniqueFixtures = new Map<string, ASFixture>()
  for (const response of successfulResponses) {
    for (const fixture of response.value) {
      if (fixture?.id) uniqueFixtures.set(String(fixture.id), fixture)
    }
  }

  // Prioritise active games, then the nearest kickoff. Cap the daily workload.
  const allFixtures = [...uniqueFixtures.values()].sort((a, b) => {
    const aLive = ['1H', 'HT', '2H', 'ET', 'P', 'BT', 'LIVE'].includes(a.status?.short || '')
    const bLive = ['1H', 'HT', '2H', 'ET', 'P', 'BT', 'LIVE'].includes(b.status?.short || '')
    if (aLive !== bLive) return aLive ? -1 : 1
    return new Date(a.date).getTime() - new Date(b.date).getTime()
  })
  const fixtures = allFixtures.slice(0, 120)
  result.truncated = allFixtures.length > fixtures.length

  await mapWithConcurrency(fixtures, 5, async fixture => {
    checkTimeout()
    try {
      await upsertApiSportsFixture(fixture, result)
    } catch (error) {
      result.failed++
      console.error(`[SYNC/API-Sports] Fixture ${fixture.id} failed:`, error)
    }
  })

  return result
}

async function upsertApiSportsFixture(
  fixture: ASFixture,
  result: { created: number; updated: number; processed: number; failed: number; truncated: boolean; providerSucceeded: boolean },
): Promise<void> {
  const homeSourceId = String(fixture.teams?.home?.id || '')
  const awaySourceId = String(fixture.teams?.away?.id || '')
  const fixtureSourceId = String(fixture.id || '')
  if (!fixtureSourceId || !homeSourceId || !awaySourceId || !fixture.date || !Number.isFinite(new Date(fixture.date).getTime())) {
    throw new Error('Provider returned a fixture with an invalid ID, team ID, or kickoff date')
  }

  const league = AS_LEAGUES.find(item => item.id === fixture.league?.id)
  const leagueCode = league?.code || `AS-${fixture.league?.id ?? 'UNKNOWN'}`
  const season = String(fixture.league?.season || new Date(fixture.date).getUTCFullYear())
  const syncedAt = new Date()
  const matchWhere = { source_sourceId: { source: 'api-sports', sourceId: fixtureSourceId } }

  const wasExisting = await db.$transaction(async tx => {
    const existing = await tx.match.findUnique({
      where: matchWhere,
      select: { id: true },
    })

    const [homeTeam, awayTeam] = await Promise.all([
      tx.team.upsert({
        where: { source_sourceId: { source: 'api-sports', sourceId: homeSourceId } },
        update: {
          name: fixture.teams.home.name,
          logo: fixture.teams.home.logo,
          league: fixture.league?.name || '',
          leagueCode,
          country: fixture.league?.country || '',
          lastSyncedAt: syncedAt,
        },
        create: {
          externalId: homeSourceId,
          name: fixture.teams.home.name,
          code: fixture.teams.home.name.substring(0, 3).toUpperCase(),
          logo: fixture.teams.home.logo,
          league: fixture.league?.name || '',
          leagueCode,
          country: fixture.league?.country || '',
          source: 'api-sports',
          sourceId: homeSourceId,
          lastSyncedAt: syncedAt,
        },
      }),
      tx.team.upsert({
        where: { source_sourceId: { source: 'api-sports', sourceId: awaySourceId } },
        update: {
          name: fixture.teams.away.name,
          logo: fixture.teams.away.logo,
          league: fixture.league?.name || '',
          leagueCode,
          country: fixture.league?.country || '',
          lastSyncedAt: syncedAt,
        },
        create: {
          externalId: awaySourceId,
          name: fixture.teams.away.name,
          code: fixture.teams.away.name.substring(0, 3).toUpperCase(),
          logo: fixture.teams.away.logo,
          league: fixture.league?.name || '',
          leagueCode,
          country: fixture.league?.country || '',
          source: 'api-sports',
          sourceId: awaySourceId,
          lastSyncedAt: syncedAt,
        },
      }),
    ])

    const matchData = {
      externalId: fixtureSourceId,
      homeTeamId: homeTeam.id,
      awayTeamId: awayTeam.id,
      competition: fixture.league?.name || league?.name || 'Unknown competition',
      competitionCode: leagueCode,
      season,
      round: fixture.league?.round || null,
      date: new Date(fixture.date),
      status: mapASStatus(fixture.status?.short || 'NS'),
      minute: fixture.status?.elapsed ?? null,
      venue: null as string | null,
      homeScore: fixture.goals?.home ?? 0,
      awayScore: fixture.goals?.away ?? 0,
      halfTimeHome: fixture.score?.halftime?.home ?? null,
      halfTimeAway: fixture.score?.halftime?.away ?? null,
      source: 'api-sports',
      sourceId: fixtureSourceId,
      lastSyncedAt: syncedAt,
    }

    await tx.match.upsert({
      where: matchWhere,
      update: matchData,
      create: matchData,
    })
    return Boolean(existing)
  })

  result.processed++
  if (wasExisting) result.updated++
  else result.created++
}

// ── API-Sports Standings Sync ──────────────────────────────────────────────

async function syncStandingsFromApiSports(): Promise<{
  created: number
  updated: number
}> {
  const result = { created: 0, updated: 0 }
  // Use current season: if month >= July, use current year; else previous year
  const now = new Date()
  const season = String(now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1)
  const topLeagues = AS_LEAGUES // sync all configured leagues

  for (const league of topLeagues) {
    checkTimeout()
    try {
      const nowS = new Date()
      const season = String(nowS.getMonth() >= 6 ? nowS.getFullYear() : nowS.getFullYear() - 1)
      const seasonNum = nowS.getMonth() >= 6 ? nowS.getFullYear() : nowS.getFullYear() - 1
      const standingsGroups = await fetchASStandings(league.id, seasonNum)
      for (const group of standingsGroups) {
        for (const entry of group) {
          checkTimeout()
          try {
            await db.standingEntry.upsert({
              where: {
                competitionCode_season_teamName: {
                  competitionCode: league.code,
                  season,
                  teamName: entry.team.name,
                },
              },
              update: {
                teamLogo: entry.team.logo,
                competition: league.name,
                rank: entry.rank,
                played: entry.all.played,
                wins: entry.all.win,
                draws: entry.all.draw,
                losses: entry.all.lose,
                goalsFor: entry.all.goals.for,
                goalsAgainst: entry.all.goals.against,
                goalDiff: entry.goalsDiff,
                points: entry.points,
                form: entry.form || null,
                homeRecord: `${entry.home.win}-${entry.home.draw}-${entry.home.lose}`,
                source: 'api-sports',
                lastSyncedAt: new Date(),
              },
              create: {
                teamName: entry.team.name,
                teamLogo: entry.team.logo,
                competition: league.name,
                competitionCode: league.code,
                season,
                rank: entry.rank,
                played: entry.all.played,
                wins: entry.all.win,
                draws: entry.all.draw,
                losses: entry.all.lose,
                goalsFor: entry.all.goals.for,
                goalsAgainst: entry.all.goals.against,
                goalDiff: entry.goalsDiff,
                points: entry.points,
                form: entry.form || null,
                homeRecord: `${entry.home.win}-${entry.home.draw}-${entry.home.lose}`,
                source: 'api-sports',
              },
            })
            result.created++
          } catch {
            result.updated++
          }
        }
      }
    } catch (err: any) {
      if (err.message?.includes('timeout')) throw err
      console.warn(`[SYNC/API-Sports] Standings failed for ${league.code}:`, err.message)
    }
  }

  return result
}

// ═════════════════════════════════════════════════════════════════════════
// UNDERSTAT ANALYTICAL ENRICHMENT (Phase 1: team xG/xGA only)
// Runs AFTER API-Sports sync so that canonical teams exist in DB.
// ═════════════════════════════════════════════════════════════════════════

const UNDERSTAT_LEAGUES = ['PL', 'LIGA', 'SA', 'BL', 'L1'] as const
// Understat uses calendar year for the season (e.g. 2024 = 24/25, 2025 = 25/26)
function getUnderstatSeason(): string {
  const now = new Date()
  // If we're in Jan-Jun 2025, season is still 2024 (24/25)
  // If we're in Jul-Dec 2025, season is 2025 (25/26)
  return String(now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1)
}
const UNDERSTAT_SEASON = getUnderstatSeason()

async function syncUnderstatAnalytics(onlyLeague?: string): Promise<{
  resolved: number
  unresolved: number
  updated: number
}> {
  const result = { resolved: 0, unresolved: 0, updated: 0 }

  const selectedLeagues = onlyLeague ? UNDERSTAT_LEAGUES.filter(code => code === onlyLeague) : UNDERSTAT_LEAGUES
  for (const leagueCode of selectedLeagues) {
    checkTimeout()
    try {
      const understatTeams = await fetchUnderstatLeagueTeams(leagueCode, parseInt(UNDERSTAT_SEASON))
      if (understatTeams.length === 0) continue

      const { resolved, unresolved } = await resolveUnderstatTeams(
        db, understatTeams.map(t => ({ id: t.id, title: t.title, team_name: t.team_name || t.title })), leagueCode, UNDERSTAT_SEASON,
      )

      result.resolved += resolved.length
      result.unresolved += unresolved.length

      // Upsert resolved teams' analytics
      // NOTE: The new Understat API does NOT return xG/xGA at team level.
      // We compute per-game xG from match-level data via computeTeamXgFromMatches.
      // This makes one additional fetch per resolved team (rate-limited, so we
      // process only the first 3 resolved teams per league per sync cycle).
      const teamsToProcess = resolved.slice(0, 2)

      for (const r of teamsToProcess) {
        checkTimeout()
        try {
          // Compute real xG from match history
          const xgData = await computeTeamXgFromMatches(
            r.understatTeamId, parseInt(UNDERSTAT_SEASON),
          )

          if (!xgData || xgData.matchesPlayed === 0) {
            console.warn(`[SYNC/Understat] No xG data for ${r.matchedDbTeamName} (${r.understatTeamId})`)
            continue
          }

          const xgPerGame = Math.round((xgData.totalXg / xgData.matchesPlayed) * 100) / 100
          const xgaPerGame = Math.round((xgData.totalXga / xgData.matchesPlayed) * 100) / 100

          if (xgPerGame < 0 || xgaPerGame < 0) {
            console.warn(`[SYNC/Understat] Invalid xG for ${r.matchedDbTeamName}: xG=${xgPerGame}, xGA=${xgaPerGame}`)
            continue
          }

          // Link understat identity to canonical team
          const canonicalId = await linkUnderstatToCanonical(
            db, r.dbTeamId, r.understatTeamId,
            r.understatTeamName, r.confidence, r.method,
          )

          const now = new Date()
          const freshness = classifyFreshness(now)

          await db.teamAnalytic.upsert({
            where: {
              teamId_source_season_leagueCode: {
                teamId: r.dbTeamId,
                source: 'understat',
                season: UNDERSTAT_SEASON,
                leagueCode,
              },
            },
            update: {
              xgPerGame,
              xgaPerGame,
              npxGPerGame: xgData.matchesPlayed > 0
                ? Math.round((xgData.npxG / xgData.matchesPlayed) * 100) / 100
                : null,
              truthClass: 'REAL',
              dataFreshness: freshness,
              canonicalTeamId: canonicalId,
              syncedAt: now,
            },
            create: {
              teamId: r.dbTeamId,
              source: 'understat',
              season: UNDERSTAT_SEASON,
              leagueCode,
              xgPerGame,
              xgaPerGame,
              npxGPerGame: xgData.matchesPlayed > 0
                ? Math.round((xgData.npxG / xgData.matchesPlayed) * 100) / 100
                : null,
              truthClass: 'REAL',
              dataFreshness: freshness,
              sourceTeamId: String(r.understatTeamId),
              sourceTeamName: r.understatTeamName,
              canonicalTeamId: canonicalId,
              syncedAt: now,
            },
          })
          result.updated++
          console.log(`[SYNC/Understat] ${r.matchedDbTeamName}: xG/g=${xgPerGame}, xGA/g=${xgaPerGame} (${xgData.matchesPlayed} matches, ${r.confidence})`)
        } catch (err) {
          console.warn(`[SYNC/Understat] Failed to upsert for ${r.matchedDbTeamName}:`, err)
        }
      }

      if (resolved.length > 3) {
        console.log(`[SYNC/Understat] ${leagueCode}: ${resolved.length - 3} teams deferred to next sync cycle (rate limit)`)
      }

      // Log unresolved teams
      for (const u of unresolved) {
        console.warn(
          `[SYNC/Understat] UNRESOLVED: ${u.understatTeamName} ` +
          `(id=${u.understatTeamId}, league=${leagueCode})`,
        )
      }
    } catch (err: any) {
      if (err.message?.includes('timeout')) throw err
      console.warn(`[SYNC/Understat] Failed for ${leagueCode}:`, err.message)
    }
  }

  await logSync('understat', 'team_analytics', 'success',
    result.resolved + result.unresolved, result.resolved, result.updated)

  return result
}

// ── API-Sports Teams Sync (full team info + venue) ────────────────────────

async function syncTeamsFromApiSports(): Promise<{
  created: number
  updated: number
}> {
  const result = { created: 0, updated: 0 }
  const now = new Date()
  const season = now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1
  const topLeagues = AS_LEAGUES.slice(0, 8) // PL, LIGA, SA, BL, L1, MLS, UCL, UEL

  for (const league of topLeagues) {
    checkTimeout()
    try {
      // Free plan covers 2022-2024
      const teams = await fetchLeagueTeams(league.id, season)
      for (const t of teams) {
        checkTimeout()
        try {
          await db.team.upsert({
            where: { source_sourceId: { source: 'api-sports', sourceId: String(t.id) } },
            update: {
              name: t.name,
              code: t.code || t.name.substring(0, 3).toUpperCase(),
              logo: t.logo,
              country: t.country,
              founded: t.founded,
              venueName: t.venue?.name,
              venueCapacity: t.venue?.capacity,
              league: league.name,
              leagueCode: league.code,
              source: 'api-sports',
              lastSyncedAt: new Date(),
            },
            create: {
              externalId: String(t.id),
              name: t.name,
              code: t.code || t.name.substring(0, 3).toUpperCase(),
              logo: t.logo,
              country: t.country,
              founded: t.founded,
              venueName: t.venue?.name,
              venueCapacity: t.venue?.capacity,
              league: league.name,
              leagueCode: league.code,
              source: 'api-sports',
              sourceId: String(t.id),
            },
          })
          result.created++
        } catch {
          result.updated++
        }
      }
    } catch (err: any) {
      if (err.message?.includes('timeout')) throw err
      console.warn(`[SYNC/API-Sports] Teams failed for ${league.code}:`, err.message)
    }
  }

  return result
}

// ── API-Sports Player Stats Sync (top scorers + squad info) ───────────────

async function syncPlayersFromApiSports(): Promise<{
  created: number
  updated: number
}> {
  const result = { created: 0, updated: 0 }
  const now = new Date()
  const season = now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1
  const topLeagues = AS_LEAGUES.slice(0, 6)

  for (const league of topLeagues) {
    checkTimeout()
    try {
      // Free plan covers 2022-2024
      const scorers = await fetchTopScorers(league.id, season)
      for (const s of scorers) {
        checkTimeout()
        const p = s.player
        const stat = s.statistics?.[0]
        if (!stat) continue

        // Find or create the team
        const teamSourceId = String(stat.team.id)
        let team = await db.team.findUnique({
          where: { source_sourceId: { source: 'api-sports', sourceId: teamSourceId } },
        })
        if (!team) {
          team = await db.team.create({
            data: {
              externalId: teamSourceId,
              name: stat.team.name,
              code: stat.team.name.substring(0, 3).toUpperCase(),
              logo: stat.team.logo,
              league: league.name,
              leagueCode: league.code,
              source: 'api-sports',
              sourceId: teamSourceId,
            },
          })
        }

        try {
          await db.player.upsert({
            where: { source_sourceId: { source: 'api-sports', sourceId: String(p.id) } },
            update: {
              name: p.name,
              firstName: p.firstname,
              lastName: p.lastname,
              age: p.age,
              nationality: p.nationality,
              photo: p.photo,
              teamId: team.id,
              appearances: stat.games?.appearences || 0,
              minutesPlayed: stat.games?.minutes || 0,
              goals: stat.goals?.total || 0,
              assists: stat.goals?.assists || 0,
              yellowCards: stat.cards?.yellow || 0,
              redCards: stat.cards?.red || 0,
              rating: null, // API-Sports top scorers doesn't include rating
              season: String(league.id), // store league id for reference
              source: 'api-sports',
              lastSyncedAt: new Date(),
            },
            create: {
              externalId: String(p.id),
              name: p.name,
              firstName: p.firstname,
              lastName: p.lastname,
              age: p.age,
              nationality: p.nationality,
              photo: p.photo,
              teamId: team.id,
              appearances: stat.games?.appearences || 0,
              minutesPlayed: stat.games?.minutes || 0,
              goals: stat.goals?.total || 0,
              assists: stat.goals?.assists || 0,
              yellowCards: stat.cards?.yellow || 0,
              redCards: stat.cards?.red || 0,
              season: String(league.id),
              source: 'api-sports',
              sourceId: String(p.id),
            },
          })
          result.created++
        } catch {
          result.updated++
        }
      }
    } catch (err: any) {
      if (err.message?.includes('timeout')) throw err
      console.warn(`[SYNC/API-Sports] Players failed for ${league.code}:`, err.message)
    }
  }

  return result
}

// ═══════════════════════════════════════════════════════════════════════════════
// ESPN SYNC — Fallback (no API key needed, but lower quality)
// ═══════════════════════════════════════════════════════════════════════════════

async function fetchScoreboardForLeague(league: { espnId: string; name: string; code: string }) {
  const SITE_V2 = 'https://site.api.espn.com/apis/v2/sports/soccer'
  const url = `${SITE_V2}/${league.espnId}/scoreboard`
  try {
    const res = await fetch(url, { cache: 'no-store' })
    if (!res.ok) return []
    const data = await res.json()
    const events: any[] = []
    for (const event of data.events || []) {
      const comp = event.competitions?.[0]
      if (!comp) continue
      const competitors = comp.competitors || []
      if (competitors.length < 2) continue
      const home = competitors.find((c: any) => c.homeAway === 'home') || competitors[0]
      const away = competitors.find((c: any) => c.homeAway === 'away') || competitors[1]
      const statusDetail = comp.status?.type?.detail || ''
      const minuteMatch = statusDetail.match(/(\d+)\s*'/)
      events.push({
        id: event.id?.toString() || '',
        homeTeamId: home.team?.id?.toString() || '',
        homeTeamName: home.team?.displayName || 'Unknown',
        homeTeamAbbr: home.team?.abbreviation || '???',
        homeTeamLogo: home.team?.logo || '',
        homeTeamColor: home.team?.color || '#00e676',
        awayTeamId: away.team?.id?.toString() || '',
        awayTeamName: away.team?.displayName || 'Unknown',
        awayTeamAbbr: away.team?.abbreviation || '???',
        awayTeamLogo: away.team?.logo || '',
        awayTeamColor: away.team?.color || '#ffffff',
        homeScore: parseInt(home.score) || 0,
        awayScore: parseInt(away.score) || 0,
        status: comp.status?.type?.name || 'STATUS_SCHEDULED',
        date: event.date || '',
        venue: comp.venue?.fullName || '',
        competition: event.name || league.name,
        competitionCode: league.code,
        minute: minuteMatch ? parseInt(minuteMatch[1]) : undefined,
      })
    }
    return events
  } catch (err) {
    console.error(`[SYNC/ESPN] Failed to fetch ${league.espnId}:`, err)
    return []
  }
}

async function syncFixturesFromESPN(): Promise<{
  created: number
  updated: number
  processed: number
}> {
  const result = { created: 0, updated: 0, processed: 0 }

  const results = await Promise.allSettled(
    ESPN_LEAGUES.slice(0, 8).map(league => fetchScoreboardForLeague(league))
  )

  for (const r of results) {
    if (r.status !== 'fulfilled') continue
    const matches = r.value
    for (const m of matches) {
      checkTimeout()
      result.processed++

      const homeTeam = await db.team.upsert({
        where: { source_sourceId: { source: 'espn', sourceId: m.homeTeamId } },
        update: {
          name: m.homeTeamName,
          code: m.homeTeamAbbr,
          logo: m.homeTeamLogo,
          primaryColor: m.homeTeamColor,
          leagueCode: m.competitionCode,
          source: 'espn',
          lastSyncedAt: new Date(),
        },
        create: {
          externalId: m.homeTeamId,
          name: m.homeTeamName,
          code: m.homeTeamAbbr,
          logo: m.homeTeamLogo,
          primaryColor: m.homeTeamColor,
          leagueCode: m.competitionCode,
          source: 'espn',
          sourceId: m.homeTeamId,
        },
      })

      const awayTeam = await db.team.upsert({
        where: { source_sourceId: { source: 'espn', sourceId: m.awayTeamId } },
        update: {
          name: m.awayTeamName,
          code: m.awayTeamAbbr,
          logo: m.awayTeamLogo,
          primaryColor: m.awayTeamColor,
          leagueCode: m.competitionCode,
          source: 'espn',
          lastSyncedAt: new Date(),
        },
        create: {
          externalId: m.awayTeamId,
          name: m.awayTeamName,
          code: m.awayTeamAbbr,
          logo: m.awayTeamLogo,
          primaryColor: m.awayTeamColor,
          leagueCode: m.competitionCode,
          source: 'espn',
          sourceId: m.awayTeamId,
        },
      })

      const matchData = {
        externalId: m.id,
        homeTeamId: homeTeam.id,
        awayTeamId: awayTeam.id,
        competition: m.competition,
        competitionCode: m.competitionCode,
        date: m.date ? new Date(m.date) : null,
        status: mapStatus(m.status),
        minute: m.minute ?? null,
        venue: m.venue,
        homeScore: m.homeScore,
        awayScore: m.awayScore,
        source: 'espn',
        sourceId: m.id,
        lastSyncedAt: new Date(),
      }

      try {
        await db.match.upsert({
          where: { source_sourceId: { source: 'espn', sourceId: m.id } },
          update: matchData,
          create: matchData,
        })
        result.created++
      } catch {
        result.updated++
      }
    }
  }

  return result
}

// ── ESPN Standings Sync ────────────────────────────────────────────────────

async function syncStandingsFromESPN(): Promise<{
  created: number
}> {
  const topLeagues = ['PL', 'LIGA', 'SA', 'BL', 'L1', 'UCL']
  let totalCreated = 0
  const now = new Date()
  const season = String(now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1)

  const results = await Promise.allSettled(
    topLeagues.map(async (code) => {
      const league = ESPN_LEAGUES.find(l => l.code === code)
      if (!league) return []
      const standings = await fetchESPNStandings(code)
      return standings.map(s => ({
        leagueCode: code,
        leagueName: league.name,
        ...s,
      }))
    })
  )

  for (const r of results) {
    if (r.status !== 'fulfilled') continue
    for (const entry of r.value) {
      checkTimeout()
      const code = entry.leagueCode
      const leagueName = entry.leagueName
      try {
        await db.standingEntry.upsert({
          where: {
            competitionCode_season_teamName: {
              competitionCode: code,
              season,
              teamName: entry.team,
            },
          },
          update: {
            teamCode: entry.code,
            teamLogo: entry.logo,
            competition: leagueName,
            rank: entry.rank,
            played: entry.played,
            wins: entry.wins,
            draws: entry.draws,
            losses: entry.losses,
            goalsFor: entry.goalsFor,
            goalsAgainst: entry.goalsAgainst,
            goalDiff: entry.goalDiff,
            points: entry.points,
            form: entry.form || null,
            homeRecord: entry.homeRecord || null,
            source: 'espn',
            lastSyncedAt: new Date(),
          },
          create: {
            teamName: entry.team,
            teamCode: entry.code,
            teamLogo: entry.logo,
            competition: leagueName,
            competitionCode: code,
            season,
            rank: entry.rank,
            played: entry.played,
            wins: entry.wins,
            draws: entry.draws,
            losses: entry.losses,
            goalsFor: entry.goalsFor,
            goalsAgainst: entry.goalsAgainst,
            goalDiff: entry.goalDiff,
            points: entry.points,
            form: entry.form || null,
            homeRecord: entry.homeRecord || null,
            source: 'espn',
          },
        })
        totalCreated++
      } catch (err) {
        console.warn(`[SYNC/Standings] Failed to upsert ${entry.team} in ${code}:`, err)
      }
    }
  }

  return { created: totalCreated }
}

// ── SyncLog Helper ──────────────────────────────────────────────────────────

async function logSync(
  source: string,
  action: string,
  status: string,
  processed: number,
  created: number,
  updated: number,
  errorMessage?: string
) {
  try {
    await db.syncLog.create({
      data: {
        source,
        action,
        status,
        recordsProcessed: processed,
        recordsCreated: created,
        recordsUpdated: updated,
        durationMs: elapsed(),
        errorMessage: errorMessage || null,
      },
    })
  } catch (err) {
    console.error('[SYNC] Failed to write SyncLog:', err)
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
// MAIN HANDLER
// ═══════════════════════════════════════════════════════════════════════════════

export async function GET(req: NextRequest) {
  // 1. Validate cron secret (skip if ?force=true for manual triggers)
  const forceSync = new URL(req.url).searchParams.get('force') === 'true'
  if (!forceSync && !validateCron(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const summary: any = {
    success: true,
    syncs: {
      fixtures: { source: 'none', created: 0, updated: 0 },
      standings: { source: 'none', created: 0, updated: 0 },
      teams: { source: 'none', created: 0, updated: 0 },
      players: { source: 'none', created: 0, updated: 0 },
      understat: { source: 'none', resolved: 0, unresolved: 0, updated: 0 },
    },
    durationMs: 0,
  }

  try {
    // ═══ 2. API-Sports: Fixtures + Standings + Teams + Players ═══
    let apiSportsAvailable = false

    // 2a. Fixtures (live + today's top 5 leagues)
    try {
      const fixResult = await syncFixturesFromApiSports()
      if (fixResult.processed > 0) {
        apiSportsAvailable = true
        summary.syncs.fixtures = {
          source: 'api-sports',
          created: fixResult.created,
          updated: fixResult.updated,
        }
        await logSync('api-sports', 'fixtures', 'success', fixResult.processed, fixResult.created, fixResult.updated)
      }
    } catch (err: any) {
      if (err.message?.includes('timeout')) {
        console.warn('[SYNC] API-Sports fixtures timeout')
        await logSync('api-sports', 'fixtures', 'partial', 0, 0, 0, err.message)
      } else {
        console.warn('[SYNC] API-Sports fixtures failed:', err.message)
      }
    }

    // 2b. Standings (top 10 leagues — only if API-Sports is working)
    if (apiSportsAvailable) {
      try {
        const stResult = await syncStandingsFromApiSports()
        summary.syncs.standings = {
          source: 'api-sports',
          created: stResult.created,
          updated: stResult.updated,
        }
        await logSync('api-sports', 'standings', 'success', stResult.created, stResult.created, stResult.updated)
      } catch (err: any) {
        if (err.message?.includes('timeout')) {
          console.warn('[SYNC] API-Sports standings timeout')
          await logSync('api-sports', 'standings', 'partial', 0, 0, 0, err.message)
        } else {
          console.warn('[SYNC] API-Sports standings failed:', err.message)
        }
      }
    }

    // 2c. Teams (top 5 leagues — venue info, country, etc.)
    if (apiSportsAvailable) {
      try {
        const tmResult = await syncTeamsFromApiSports()
        summary.syncs.teams = {
          source: 'api-sports',
          created: tmResult.created,
          updated: tmResult.updated,
        }
        await logSync('api-sports', 'teams', 'success', tmResult.created + tmResult.updated, tmResult.created, tmResult.updated)
      } catch (err: any) {
        if (err.message?.includes('timeout')) {
          console.warn('[SYNC] API-Sports teams timeout')
        } else {
          console.warn('[SYNC] API-Sports teams failed:', err.message)
        }
      }
    }

    // 2d. Player stats (top scorers, top 5 leagues)
    if (apiSportsAvailable) {
      try {
        const plResult = await syncPlayersFromApiSports()
        summary.syncs.players = {
          source: 'api-sports',
          created: plResult.created,
          updated: plResult.updated,
        }
        await logSync('api-sports', 'players', 'success', plResult.created + plResult.updated, plResult.created, plResult.updated)
      } catch (err: any) {
        if (err.message?.includes('timeout')) {
          console.warn('[SYNC] API-Sports players timeout')
        } else {
          console.warn('[SYNC] API-Sports players failed:', err.message)
        }
      }
    }

    // ═══ 2.5 Build Canonical Entities (after teams exist) ═══
    try {
      checkTimeout()
      const canonResult = await buildCanonicalEntities(db)
      summary.syncs.canonical = {
        source: 'canonical',
        canonicalTeams: canonResult.canonicalTeamsCreated,
        identities: canonResult.identitiesCreated,
      }
      console.log(`[SYNC] Canonical: ${canonResult.canonicalTeamsCreated} teams, ${canonResult.identitiesCreated} identities`)
    } catch (err: any) {
      if (err.message?.includes('timeout')) throw err
      console.warn('[SYNC] Canonical entity build failed:', err.message)
    }

    // ═══ 3. Understat Analytical Enrichment ═══
    try {
      checkTimeout()
      const usResult = await syncUnderstatAnalytics()
      summary.syncs.understat = {
        source: 'understat',
        resolved: usResult.resolved,
        unresolved: usResult.unresolved,
        updated: usResult.updated,
      }
    } catch (err: any) {
      if (err.message?.includes('timeout')) {
        console.warn('[SYNC] Understat timeout')
        await logSync('understat', 'team_analytics', 'partial', 0, 0, 0, err.message)
      } else {
        console.warn('[SYNC] Understat failed:', err.message)
      }
    }

    // ═══ 3.5 Odds Snapshot (The Odds API — key configured, sync never triggered) ═══
    try {
      checkTimeout()
      const { fetchSoccerOdds } = await import('@/lib/the-odds-api')
      const rawOdds = await fetchSoccerOdds()
      let oddsSaved = 0
      const now = new Date()
      for (const o of rawOdds.slice(0, 50)) { // Limit to 50 to stay within time budget
        checkTimeout()
        let homeWin: number | null = null
        let draw: number | null = null
        let awayWin: number | null = null
        let bookmaker = ''
        for (const bm of o.bookmakers || []) {
          for (const market of bm.markets || []) {
            if (market.key === 'h2h' && !homeWin) {
              const h = market.outcomes.find((x: { name: string }) => x.name === o.home_team)
              const d = market.outcomes.find((x: { name: string }) => x.name === 'Draw')
              const a = market.outcomes.find((x: { name: string }) => x.name === o.away_team)
              if (h && a) {
                homeWin = h.price > 0 ? (h.price / 100) + 1 : (100 / Math.abs(h.price)) + 1
                draw = d ? (d.price > 0 ? (d.price / 100) + 1 : (100 / Math.abs(d.price)) + 1) : null
                awayWin = a.price > 0 ? (a.price / 100) + 1 : (100 / Math.abs(a.price)) + 1
                bookmaker = bm.title
              }
            }
          }
          if (homeWin) break
        }
        if (!homeWin) continue
        try {
          await db.oddsSnapshot.create({
            data: {
              externalId: o.id,
              source: 'the-odds-api',
              sportKey: o.sport_key,
              homeTeam: o.home_team,
              awayTeam: o.away_team,
              commenceTime: o.commence_time ? new Date(o.commence_time) : null,
              homeWinOdds: homeWin,
              drawOdds: draw,
              awayWinOdds: awayWin,
              bookmaker,
              rawData: JSON.stringify(o.bookmakers?.slice(0, 2) || []),
              fetchedAt: now,
            },
          })
          oddsSaved++
        } catch {
          // Duplicate snapshot — already exists
        }
      }
      summary.syncs.odds = { source: 'the-odds-api', saved: oddsSaved }
      await logSync('the-odds-api', 'odds', 'success', oddsSaved, oddsSaved, 0)
      console.log(`[SYNC] Odds: ${oddsSaved} snapshots saved`)
    } catch (err: any) {
      if (err.message?.includes('timeout')) {
        console.warn('[SYNC] Odds timeout')
      } else {
        console.error('[SYNC] Odds failed:', err)
        await logSync('the-odds-api', 'odds', 'error', 0, 0, 0, String(err))
      }
    }

    // ═══ 4. ESPN Fallback — only if API-Sports didn't return fixtures ═══
    if (!apiSportsAvailable) {
      try {
        const espnResult = await syncFixturesFromESPN()
        summary.syncs.fixtures = {
          source: 'espn',
          created: espnResult.created,
          updated: espnResult.updated,
        }
        await logSync('espn', 'fixtures', 'success', espnResult.processed, espnResult.created, espnResult.updated)
      } catch (err: any) {
        console.error('[SYNC] ESPN fixtures failed:', err)
        await logSync('espn', 'fixtures', 'error', 0, 0, 0, String(err))
        summary.syncs.fixtures.error = String(err)
      }

      // ESPN Standings fallback
      try {
        const standingsResult = await syncStandingsFromESPN()
        summary.syncs.standings = {
          source: 'espn',
          created: standingsResult.created,
          updated: 0,
        }
        await logSync('espn', 'standings', 'success', standingsResult.created, standingsResult.created, 0)
      } catch (err: any) {
        if (err.message?.includes('timeout')) {
          console.warn('[SYNC] ESPN standings timeout')
          await logSync('espn', 'standings', 'partial', 0, 0, 0, err.message)
        } else {
          console.error('[SYNC] ESPN standings failed:', err)
          await logSync('espn', 'standings', 'error', 0, 0, 0, String(err))
        }
      }
    }

    summary.durationMs = elapsed()
    console.log(`[SYNC] Complete in ${summary.durationMs}ms`, JSON.stringify(summary.syncs))

    return NextResponse.json(summary)
  } catch (error) {
    const duration = elapsed()
    console.error(`[SYNC] Fatal error after ${duration}ms:`, error)
    summary.success = false
    summary.durationMs = duration
    summary.error = error instanceof Error ? error.message : String(error)
    return NextResponse.json(summary, { status: 500 })
  }
}

// Also allow POST for manual triggering
export async function POST(req: NextRequest) {
  return GET(req)
}

