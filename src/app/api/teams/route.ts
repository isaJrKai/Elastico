import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { fetchTeams } from '@/lib/football-data'
import { getStandingsSnapshot } from '@/lib/standings-service'
import { isTeamStatsFresh } from '@/lib/team-freshness'
import { rateLimit } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

function getSeason(): string {
  const now = new Date()
  return String(now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1)
}

function normalizeTeamName(value: string): string {
  return value.toLowerCase().replace(/\b(fc|afc|cf|club)\b/g, '').replace(/[^a-z0-9]/g, '')
}

type TeamApiRecord = {
  id: string; externalId: string | null; name: string; code: string; logo: string
  primaryColor: string; secondaryColor: string; country: string; league: string; leagueCode: string
  eloRating: number | null; wins: number | null; draws: number | null; losses: number | null
  goalsFor: number | null; goalsAgainst: number | null; played: number | null; points: number | null
  playerCount: number; source: string; statsSource: string; statsFreshness: 'CURRENT' | 'STALE' | 'MISSING'
  lastSyncedAt: string | null; xgPerGame: number | null; xgaPerGame: number | null; npxGPerGame: number | null
  xgTruthClass: string | null; xgSource: string | null; xgFreshness: string; xgSyncedAt: string | null
  form: string | null; possession: number | null; passAccuracy: number | null; pressIntensity: number | null; style: string | null
}

function statsFreshness(value: string): 'CURRENT' | 'STALE' | 'MISSING' {
  if (value === 'fresh' || value === 'provider-fetched') return 'CURRENT'
  if (value === 'stale') return 'STALE'
  return 'MISSING'
}

export async function GET(req: NextRequest) {
  try {
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
    const rl = rateLimit(`teams:${ip}`, 30, 60_000)
    if (!rl.allowed) return NextResponse.json({ error: 'Rate limited', retryAfterMs: rl.retryAfterMs }, { status: 429 })

    const { searchParams } = new URL(req.url)
    // The comparison and tactical workspaces default to the Premier League.
    // Never return the 13k+ unscoped canonical-team catalogue to the browser.
    const league = searchParams.get('league') || 'PL'
    const search = searchParams.get('search')?.trim().toLowerCase() || ''
    const season = getSeason()

    const [snapshot, canonicalTeams] = await Promise.all([
      getStandingsSnapshot(league, season),
      db.canonicalTeam.findMany({
        where: { leagueCode: league },
        include: {
          analytics: { orderBy: { syncedAt: 'desc' }, take: 1 },
        },
        orderBy: { displayName: 'asc' },
      }),
    ])

    const canonicalByName = new Map(canonicalTeams.map(team => [normalizeTeamName(team.displayName), team]))
    const canonicalByCode = new Map(canonicalTeams.filter(team => team.shortCode).map(team => [team.shortCode!.toUpperCase(), team]))
    const canonicalNames = canonicalTeams.map(team => team.displayName)
    const legacyTeams = canonicalNames.length
      ? await db.team.findMany({
          where: { name: { in: canonicalNames } },
          include: { _count: { select: { players: true } } },
        })
      : []
    const legacyByName = new Map(legacyTeams.map(team => [normalizeTeamName(team.name), team]))
    const currentStats = statsFreshness(snapshot.freshness)
    const lastSyncedAt = snapshot.lastUpdatedAt || snapshot.fetchedAt || null

    const teams: TeamApiRecord[] = snapshot.standings.length > 0
      ? snapshot.standings.map((row): TeamApiRecord => {
          const canonical = canonicalByName.get(normalizeTeamName(row.team)) ||
            (row.code ? canonicalByCode.get(row.code.toUpperCase()) : undefined)
          const legacy = legacyByName.get(normalizeTeamName(canonical?.displayName || row.team))
          const analytic = canonical?.analytics[0]
          const xgIsFresh = analytic?.syncedAt ? isTeamStatsFresh(analytic.syncedAt) : false
          return {
            id: legacy?.id || canonical?.id || `${snapshot.source}:${normalizeTeamName(row.team)}`,
            externalId: legacy?.externalId || null,
            name: canonical?.displayName || row.team,
            code: canonical?.shortCode || legacy?.code || row.code || '',
            logo: legacy?.logo || canonical?.logo || row.logo || '',
            primaryColor: legacy?.primaryColor || canonical?.primaryColor || '#0B2E24',
            secondaryColor: legacy?.secondaryColor || canonical?.secondaryColor || '#ffffff',
            country: canonical?.country || legacy?.country || '',
            league: legacy?.league || league,
            leagueCode: league,
            // No verified ELO history is stored. Never derive an ELO rating
            // from league points or expose the database's default 1500.
            eloRating: null,
            wins: row.wins, draws: row.draws, losses: row.losses,
            goalsFor: row.goalsFor, goalsAgainst: row.goalsAgainst,
            played: row.played, points: row.points,
            playerCount: legacy?._count.players ?? 0,
            source: canonical ? 'canonical' : snapshot.source,
            statsSource: snapshot.source,
            statsFreshness: currentStats,
            lastSyncedAt,
            xgPerGame: analytic?.xgPerGame ?? null,
            xgaPerGame: analytic?.xgaPerGame ?? null,
            npxGPerGame: analytic?.npxGPerGame ?? null,
            xgTruthClass: analytic?.truthClass ?? null,
            xgSource: analytic?.source ?? null,
            xgFreshness: analytic ? (xgIsFresh ? analytic.dataFreshness || 'CURRENT' : 'STALE') : 'MISSING',
            xgSyncedAt: analytic?.syncedAt?.toISOString() || null,
            form: currentStats === 'CURRENT' ? row.form || null : null,
            possession: null, passAccuracy: null, pressIntensity: null, style: null,
          }
        })
      : canonicalTeams.map((canonical): TeamApiRecord => {
          const legacy = legacyByName.get(normalizeTeamName(canonical.displayName))
          const analytic = canonical.analytics[0]
          const played = legacy ? legacy.wins + legacy.draws + legacy.losses : 0
          const hasRecord = played > 0
          const recordFresh = hasRecord && isTeamStatsFresh(legacy?.lastSyncedAt)
          const xgIsFresh = analytic?.syncedAt ? isTeamStatsFresh(analytic.syncedAt) : false
          return {
            id: legacy?.id || canonical.id,
            externalId: legacy?.externalId || null,
            name: canonical.displayName,
            code: canonical.shortCode || legacy?.code || '',
            logo: legacy?.logo || canonical.logo || '',
            primaryColor: legacy?.primaryColor || canonical.primaryColor,
            secondaryColor: legacy?.secondaryColor || canonical.secondaryColor,
            country: canonical.country || legacy?.country || '',
            league: legacy?.league || league,
            leagueCode: league,
            eloRating: null,
            wins: hasRecord ? legacy!.wins : null,
            draws: hasRecord ? legacy!.draws : null,
            losses: hasRecord ? legacy!.losses : null,
            goalsFor: hasRecord ? legacy!.goalsFor : null,
            goalsAgainst: hasRecord ? legacy!.goalsAgainst : null,
            played: hasRecord ? played : null,
            points: null,
            playerCount: legacy?._count?.players ?? 0,
            source: 'canonical',
            statsSource: legacy?.source || 'none',
            statsFreshness: recordFresh ? 'CURRENT' : hasRecord ? 'STALE' : 'MISSING',
            lastSyncedAt: legacy?.lastSyncedAt?.toISOString() || null,
            xgPerGame: analytic?.xgPerGame ?? null,
            xgaPerGame: analytic?.xgaPerGame ?? null,
            npxGPerGame: analytic?.npxGPerGame ?? null,
            xgTruthClass: analytic?.truthClass ?? null,
            xgSource: analytic?.source ?? null,
            xgFreshness: analytic ? (xgIsFresh ? analytic.dataFreshness || 'CURRENT' : 'STALE') : 'MISSING',
            xgSyncedAt: analytic?.syncedAt?.toISOString() || null,
            form: null,
            possession: null, passAccuracy: null, pressIntensity: null, style: null,
          }
        })

    let filtered = teams
    if (search) filtered = teams.filter(team =>
      normalizeTeamName(team.name).includes(normalizeTeamName(search)) ||
      team.code.toLowerCase().includes(search)
    )

    if (filtered.length === 0 && canonicalTeams.length === 0) {
      const espnTeams = await fetchTeams(league)
      filtered = espnTeams.map((team): TeamApiRecord => ({
        id: `espn-team-${team.id}`, externalId: String(team.id),
        name: team.name, code: team.abbreviation || '',
        logo: team.logo || '', primaryColor: team.color || '#0B2E24',
        secondaryColor: '#ffffff', country: '', league, leagueCode: league,
        eloRating: null, wins: null, draws: null, losses: null,
        goalsFor: null, goalsAgainst: null, played: null, points: null,
        playerCount: 0, source: 'espn', statsSource: 'none',
        statsFreshness: 'MISSING', lastSyncedAt: null,
        xgPerGame: null, xgaPerGame: null, npxGPerGame: null,
        xgTruthClass: null, xgSource: null, xgFreshness: 'MISSING',
        xgSyncedAt: null, form: null, possession: null,
        passAccuracy: null, pressIntensity: null, style: null,
      })).filter(team => !search || normalizeTeamName(team.name).includes(normalizeTeamName(search)))
    }

    const { cacheControl, ...snapshotMetadata } = snapshot
    return NextResponse.json({
      teams: filtered,
      source: canonicalTeams.length > 0 ? 'canonical' : snapshot.source,
      statsSource: snapshot.source,
      statsFreshness: currentStats,
      total: filtered.length,
      standingsFreshness: snapshot.freshness,
      standingsLastUpdatedAt: snapshot.lastUpdatedAt || snapshot.fetchedAt || null,
      warning: snapshot.warning,
      ...(!canonicalTeams.length ? { providerMetadata: snapshotMetadata } : {}),
    }, { headers: { 'Cache-Control': cacheControl } })
  } catch (error) {
    console.error('[Teams] List error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: { 'Cache-Control': 'no-store' } })
  }
}