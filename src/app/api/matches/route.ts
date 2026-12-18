import { normalizeMatchScores } from '@/lib/match-data'
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { fetchAllLiveScores, fetchLeagueScores, mapStatus } from '@/lib/football-data'
import {
  fetchTodaysMatches, normalizeFDMatch,
} from '@/lib/football-data-org'

import { rateLimit } from '@/lib/rate-limit'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    // Rate limiting
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
    const rl = rateLimit(`matches:${ip}`, 30, 60000)
    if (!rl.allowed) {
      return NextResponse.json({ error: 'Rate limited', retryAfterMs: rl.retryAfterMs }, { status: 429 })
    }

    const { searchParams } = new URL(req.url)
    const status = searchParams.get('status') || undefined
    const parsedLimit = Number.parseInt(searchParams.get('limit') || '50', 10)
    const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 200) : 50
    const search = searchParams.get('search') || undefined
    const league = searchParams.get('league') || undefined

    // Ordinary match feeds should reflect the current provider, not the last
    // successful database sync. Search remains DB-first for historical lookup.
    if (!search) {
      try {
        const providerMatches = league
          ? await fetchLeagueScores(league)
          : await fetchAllLiveScores()
        let current = providerMatches
        if (status) current = current.filter(match => mapStatus(match.status) === status)
        current = current.slice(0, limit)

        if (current.length > 0) {
          const matches = current.map(match => ({
            id: match.id,
            externalId: match.id,
            competition: match.competition,
            competitionCode: league || null,
            homeTeam: {
              id: match.homeTeam.id,
              name: match.homeTeam.name,
              code: match.homeTeam.abbreviation,
              logo: match.homeTeam.logo,
              primaryColor: match.homeTeam.color,
            },
            awayTeam: {
              id: match.awayTeam.id,
              name: match.awayTeam.name,
              code: match.awayTeam.abbreviation,
              logo: match.awayTeam.logo,
              primaryColor: match.awayTeam.color,
            },
            homeScore: match.homeScore,
            awayScore: match.awayScore,
            status: mapStatus(match.status),
            date: match.date,
            venue: match.venue,
            minute: match.minute ?? null,
            events: [],
            source: 'espn',
            freshness: 'provider-current',
          }))

          return NextResponse.json({
            matches,
            source: 'espn-live',
            freshness: 'provider-current',
            total: current.length,
            fetchedAt: new Date().toISOString(),
          }, { headers: { 'Cache-Control': 'no-store' } })
        }
      } catch (error) {
        console.warn('[Matches] Current ESPN feed failed; falling back to stored data:', error)
      }
    }

    // ── Database fallback / historical search ─────────────────────────────
    const where: any = { source: { not: 'unknown' } }
    if (!search) {
      // Standard feeds cover a recent-results window plus future kickoffs.
      // Historical matches require an explicit search, never an unbounded cache.
      where.date = { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) }
    }
    if (status) where.status = status
    if (league) where.competitionCode = league
    if (search) {
      const q = search.toLowerCase()
      where.OR = [
        { homeTeam: { name: { contains: q } } },
        { awayTeam: { name: { contains: q } } },
        { competition: { contains: q } },
      ]
    }

    const dbMatches = await db.match.findMany({
      where,
      include: {
        homeTeam: true,
        awayTeam: true,
        events: { orderBy: { minute: 'asc' } },
      },
      orderBy: [
        { status: 'asc' },
        { date: 'asc' },
      ],
      take: limit,
    })

    if (dbMatches.length > 0) {
      const statusOrder: Record<string, number> = { live: 0, halftime: 1, upcoming: 2, finished: 3, postponed: 4 }
      const sorted = [...dbMatches].sort((a, b) => {
        const sa = statusOrder[a.status] ?? 5
        const sb = statusOrder[b.status] ?? 5
        if (sa !== sb) return sa - sb
        if (sa <= 1) return 0
        if (sa === 2) return (a.date?.getTime() || 0) - (b.date?.getTime() || 0)
        return (b.date?.getTime() || 0) - (a.date?.getTime() || 0)
      })

      const matches = sorted.map(m => ({
        id: m.id,
        externalId: m.externalId,
        competition: m.competition,
        competitionCode: m.competitionCode,
        homeTeam: {
          id: m.homeTeam.id,
          name: m.homeTeam.name,
          code: m.homeTeam.code,
          logo: m.homeTeam.logo,
          primaryColor: m.homeTeam.primaryColor,
        },
        awayTeam: {
          id: m.awayTeam.id,
          name: m.awayTeam.name,
          code: m.awayTeam.code,
          logo: m.awayTeam.logo,
          primaryColor: m.awayTeam.primaryColor,
        },
        homeScore: normalizeMatchScores(m.homeScore, m.awayScore, m.status).home,
        awayScore: normalizeMatchScores(m.homeScore, m.awayScore, m.status).away,
        halfTimeHome: m.halfTimeHome,
        halfTimeAway: m.halfTimeAway,
        status: m.status,
        date: m.date?.toISOString() || null,
        venue: m.venue,
        minute: m.minute,
        events: m.events.map(e => ({
          id: e.id, minute: e.minute, type: e.type, detail: e.detail,
          team: e.team, playerName: e.playerName, playerPhoto: e.playerPhoto,
          assistName: e.assistName,
        })),
        source: m.source,
        lastSyncedAt: m.lastSyncedAt?.toISOString() || null,
        createdAt: m.createdAt?.toISOString() || '',
        updatedAt: m.updatedAt?.toISOString() || '',
      }))

      return NextResponse.json({ matches, source: 'database', total: dbMatches.length })
    }

    // ── Fallback 1: football-data.org (most reliable — has API key) ───────
    if (process.env.FOOTBALL_DATA_API_KEY) {
      try {
        console.log('[Matches] DB empty, trying football-data.org')
        const fdMatches = await fetchTodaysMatches()
        if (fdMatches.length > 0) {
          const statusMap: Record<string, string> = {
            'SCHEDULED': 'upcoming', 'TIMED': 'upcoming', 'IN_PLAY': 'live',
            'PAUSED': 'halftime', 'FINISHED': 'finished', 'POSTPONED': 'postponed',
            'CANCELLED': 'postponed', 'SUSPENDED': 'postponed',
          }
          let filtered = fdMatches.map(normalizeFDMatch).map((m: any) => ({
            ...m,
            status: statusMap[m.status] || m.status,
          }))
          if (status) filtered = filtered.filter((m: any) => m.status === status)
          if (search) {
            const q = search.toLowerCase()
            filtered = filtered.filter((m: any) =>
              m.homeTeam.name.toLowerCase().includes(q) ||
              m.awayTeam.name.toLowerCase().includes(q) ||
              m.competition.toLowerCase().includes(q)
            )
          }
          filtered = filtered.slice(0, Math.min(limit, 200))
          if (filtered.length > 0) {
            console.log(`[Matches] football-data.org returned ${filtered.length} matches`)
            return NextResponse.json({ matches: filtered, source: 'football-data.org', total: filtered.length })
          }
        }
      } catch (err) {
        console.warn('[Matches] football-data.org fallback failed:', err)
      }
    }

    // ── Fallback 2: ESPN direct fetch ─────────────────────────────────────
    console.log('[Matches] DB empty, falling back to ESPN')
    const espnMatches = await fetchAllLiveScores()

    let filtered = espnMatches
    if (status) {
      filtered = filtered.filter(m => mapStatus(m.status) === status)
    }
    if (search) {
      const q = search.toLowerCase()
      filtered = filtered.filter(m =>
        m.homeTeam.name.toLowerCase().includes(q) ||
        m.awayTeam.name.toLowerCase().includes(q) ||
        m.venue.toLowerCase().includes(q) ||
        m.competition.toLowerCase().includes(q)
      )
    }
    filtered = filtered.slice(0, Math.min(limit, 200))

    const matches = filtered.map(m => ({
      id: m.id,
      competition: m.competition,
      homeTeam: {
        id: m.homeTeam.id,
        name: m.homeTeam.name,
        code: m.homeTeam.abbreviation,
        logo: m.homeTeam.logo,
        primaryColor: m.homeTeam.color,
      },
      awayTeam: {
        id: m.awayTeam.id,
        name: m.awayTeam.name,
        code: m.awayTeam.abbreviation,
        logo: m.awayTeam.logo,
        primaryColor: m.awayTeam.color,
      },
      homeScore: m.homeScore,
      awayScore: m.awayScore,
      status: mapStatus(m.status),
      date: m.date,
      venue: m.venue,
      minute: m.minute,
      events: [],
      source: 'espn',
    }))

    return NextResponse.json({ matches, source: 'espn', total: matches.length })
  } catch (error) {
    console.error('Matches list error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
