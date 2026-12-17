import { NextRequest, NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth'
import { rateLimit } from '@/lib/rate-limit'
import { db } from '@/lib/db'
import { loadPreMatchForecastContext } from '@/lib/forecast-context'
import { forecastWithIndependentPoissonXg } from '@/lib/xg-poisson-baseline'

interface RouteContext {
  params: Promise<{ matchId: string }>
}

/**
 * GET /api/intelligence/forecast/[matchId]
 *
 * Runs the current xG-driven independent-Poisson candidate against a
 * point-in-time evidence context. This is research/baseline output only:
 * no Prediction row is written and no user-facing recommendation is made.
 */
export async function GET(request: NextRequest, context: RouteContext) {
  const auth = await authenticateRequest(request)
  if (auth instanceof Response) return auth

  const limit = rateLimit(`intelligence-forecast:${auth.user.id}`, 5, 60_000)
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Rate limited', retryAfterMs: limit.retryAfterMs },
      { status: 429 },
    )
  }

  try {
    const { matchId } = await context.params
    const evidence = await loadPreMatchForecastContext(db, matchId, new Date())

    if (evidence.status !== 'ready') {
      return NextResponse.json({
        status: 'unavailable',
        model: 'independent-poisson-xg-v1',
        evidence,
        forecast: null,
      }, {
        status: 409,
        headers: { 'Cache-Control': 'private, no-store' },
      })
    }

    const forecast = forecastWithIndependentPoissonXg(evidence)
    return NextResponse.json({
      status: 'candidate-baseline',
      evidence,
      forecast,
      productionStatus: 'not-promoted',
    }, {
      headers: { 'Cache-Control': 'private, no-store' },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Forecast unavailable'
    const notFound = message === 'Match was not found or does not have a kickoff timestamp'
    const invalidWindow = message === 'Pre-match context can only be built before kickoff'

    return NextResponse.json(
      { error: notFound ? 'Match not found' : invalidWindow ? 'Pre-match forecast is not available after kickoff' : 'Forecast could not be computed' },
      { status: notFound ? 404 : invalidWindow ? 409 : 500 },
    )
  }
}

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
