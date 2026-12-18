import { NextResponse } from 'next/server'
import { getStandingsSnapshot } from '@/lib/standings-service'
import { rateLimit } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

function getSeason(): string {
  const now = new Date()
  return String(now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1)
}

export async function GET(request: Request) {
  try {
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
    const rl = rateLimit('standings:' + ip, 30, 60_000)
    if (!rl.allowed) return NextResponse.json({ error: 'Rate limited', retryAfterMs: rl.retryAfterMs }, { status: 429 })
    const { searchParams } = new URL(request.url)
    const competition = searchParams.get('competition') || 'PL'
    const season = searchParams.get('season') || getSeason()
    const snapshot = await getStandingsSnapshot(competition, season)
    const { cacheControl, ...payload } = snapshot
    return NextResponse.json(payload, { headers: { 'Cache-Control': cacheControl } })
  } catch (error) {
    console.error('[Standings] Error:', error)
    return NextResponse.json({ success: false, error: error instanceof Error ? error.message : 'Failed' }, { status: 500, headers: { 'Cache-Control': 'no-store' } })
  }
}