import { db } from '@/lib/db'
import { fetchStandings as fetchASStandings, AS_LEAGUES } from '@/lib/api-sports'
import { fetchStandings as fetchFDStandings } from '@/lib/football-data-org'
import { fetchStandings as fetchESPNStandings } from '@/lib/football-data'
import { isStandingsFresh } from '@/lib/standings-freshness'

export interface StandingRow {
  rank: number
  team: string
  code: string
  logo: string
  played: number
  wins: number
  draws: number
  losses: number
  goalsFor: number
  goalsAgainst: number
  goalDiff: number
  points: number
  form: string
}

export interface StandingsSnapshot {
  success: true
  source: string
  competition: string
  season: string
  freshness: 'fresh' | 'provider-fetched' | 'stale' | 'unavailable'
  lastUpdatedAt?: string
  fetchedAt?: string
  warning?: string
  standings: StandingRow[]
  cacheControl: string
}

function hasUsableRows(rows: StandingRow[]): boolean {
  return rows.length >= 4 && rows.every(row => Number.isFinite(row.rank) && row.rank > 0 && row.team.length > 0)
}

function fromDatabase(rows: any[]): StandingRow[] {
  return rows.map(row => ({
    rank: row.rank, team: row.teamName, code: row.teamCode || '', logo: row.teamLogo || '',
    played: row.played, wins: row.wins, draws: row.draws, losses: row.losses,
    goalsFor: row.goalsFor, goalsAgainst: row.goalsAgainst, goalDiff: row.goalDiff,
    points: row.points, form: row.form || '',
  }))
}

export async function getStandingsSnapshot(competition: string, season: string): Promise<StandingsSnapshot> {
  let dbRows: any[] = []
  try {
    dbRows = await db.standingEntry.findMany({
      where: { competitionCode: competition, season },
      orderBy: { rank: 'asc' },
    })
  } catch (error) {
    console.warn('[Standings] Database snapshot unavailable:', error)
  }

  const dbData = fromDatabase(dbRows)
  const dbValid = hasUsableRows(dbData)
  const latestSyncMs = dbRows.reduce((latest, row) => {
    const timestamp = row.lastSyncedAt instanceof Date ? row.lastSyncedAt.getTime() : new Date(row.lastSyncedAt || 0).getTime()
    return Number.isFinite(timestamp) && timestamp > latest ? timestamp : latest
  }, 0)
  const lastUpdatedAt = latestSyncMs > 0 ? new Date(latestSyncMs).toISOString() : undefined

  if (dbValid && lastUpdatedAt && isStandingsFresh(lastUpdatedAt)) {
    return {
      success: true, source: 'database', competition, season, freshness: 'fresh',
      lastUpdatedAt, standings: dbData, cacheControl: 'public, s-maxage=300, stale-while-revalidate=900',
    }
  }

  const now = new Date().toISOString()
  const leagueConfig = AS_LEAGUES.find(league => league.code === competition)
  if (leagueConfig) {
    try {
      const seasonNum = Number.parseInt(season, 10)
      if (Number.isFinite(seasonNum)) {
        const groups = await fetchASStandings(leagueConfig.id, seasonNum)
        const entries = groups.flat()
        const rows: StandingRow[] = entries.map(entry => ({
          rank: entry.rank, team: entry.team.name, code: '', logo: entry.team.logo || '',
          played: entry.all.played, wins: entry.all.win, draws: entry.all.draw, losses: entry.all.lose,
          goalsFor: entry.all.goals.for, goalsAgainst: entry.all.goals.against, goalDiff: entry.goalsDiff,
          points: entry.points, form: entry.form || '',
        }))
        if (hasUsableRows(rows)) return {
          success: true, source: 'api-sports', competition, season, freshness: 'provider-fetched',
          fetchedAt: now, standings: rows, cacheControl: 'public, s-maxage=21600, stale-while-revalidate=43200',
        }
      }
    } catch (error) {
      console.warn('[Standings] API-Sports failed:', error)
    }
  }

  if (process.env.FOOTBALL_DATA_API_KEY) {
    try {
      const groups = await fetchFDStandings(competition)
      const table = groups[0]?.table || []
      const rows: StandingRow[] = table.map(entry => ({
        rank: entry.position, team: entry.team.name, code: entry.team.tla || '', logo: entry.team.crest || '',
        played: entry.playedGames, wins: entry.won, draws: entry.draw, losses: entry.lost,
        goalsFor: entry.goalsFor, goalsAgainst: entry.goalsAgainst, goalDiff: entry.goalDifference,
        points: entry.points, form: entry.form || '',
      }))
      if (hasUsableRows(rows)) return {
        success: true, source: 'football-data.org', competition, season, freshness: 'provider-fetched',
        fetchedAt: now, standings: rows, cacheControl: 'public, s-maxage=1800, stale-while-revalidate=3600',
      }
    } catch (error) {
      console.warn('[Standings] football-data.org failed:', error)
    }
  }

  try {
    const espn = await fetchESPNStandings(competition)
    const rows: StandingRow[] = espn.map(row => ({
      rank: row.rank, team: row.team, code: row.code || '', logo: row.logo || '',
      played: row.played, wins: row.wins, draws: row.draws, losses: row.losses,
      goalsFor: row.goalsFor, goalsAgainst: row.goalsAgainst, goalDiff: row.goalDiff,
      points: row.points, form: row.form || '',
    }))
    if (hasUsableRows(rows)) return {
      success: true, source: 'espn', competition, season, freshness: 'provider-fetched',
      fetchedAt: now, standings: rows, cacheControl: 'public, s-maxage=1800, stale-while-revalidate=3600',
    }
  } catch (error) {
    console.warn('[Standings] ESPN failed:', error)
  }

  if (dbValid) return {
    success: true, source: 'database', competition, season, freshness: 'stale',
    lastUpdatedAt, warning: 'Live standings providers are unavailable. Showing the last saved table.',
    standings: dbData, cacheControl: 'public, s-maxage=60, stale-while-revalidate=300',
  }

  return {
    success: true, source: 'none', competition, season, freshness: 'unavailable',
    warning: 'No current provider data or usable saved standings are available.',
    standings: [], cacheControl: 'no-store',
  }
}