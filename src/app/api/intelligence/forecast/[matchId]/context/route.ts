import { NextRequest, NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth'
import { rateLimit } from '@/lib/rate-limit'
import { db } from '@/lib/db'
import { loadPreMatchForecastContext } from '@/lib/forecast-context'

interface RouteContext {
  params: Promise<{ matchId: string }>
}

/**
 * GET /api/intelligence/forecast/[matchId]/context
 *
 * Returns a read-only, point-in-time feature snapshot for a scheduled fixture.
 * It does not run the prediction engine or persist a forecast.
 */
export async function GET(request: NextRequest, context: RouteContext) {
  const auth = await authenticateRequest(request)
  if (auth instanceof Response) return auth

  const limit = rateLimit(`intelligence-context:${auth.user.id}`, 10, 60_000)
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Rate limited', retryAfterMs: limit.retryAfterMs },
      { status: 429 },
    )
  }

  try {
    const { matchId } = await context.params
    const snapshot = await loadPreMatchForecastContext(db, matchId, new Date())
    return NextResponse.json(snapshot, {
      headers: { 'Cache-Control': 'private, no-store' },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Forecast context unavailable'
    const notFound = message === 'Match was not found or does not have a kickoff timestamp'
    const invalidWindow = message === 'Pre-match context can only be built before kickoff'
    return NextResponse.json(
      { error: notFound ? 'Match not found' : invalidWindow ? 'Pre-match context is not available after kickoff' : 'Forecast context could not be built' },
      { status: notFound ? 404 : invalidWindow ? 409 : 500 },
    )
  }
}

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
