import { NextRequest, NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth'
import { rateLimit } from '@/lib/rate-limit'
import { db } from '@/lib/db'
import { loadPreMatchForecastContext } from '@/lib/forecast-context'
import { forecastBayesianPosteriorPredictive } from '@/lib/bayesian-score-forecast'

interface RouteContext {
  params: Promise<{ matchId: string }>
}

/**
 * GET /api/intelligence/forecast/[matchId]/bayesian
 *
 * Authenticated posterior-predictive candidate forecast.
 * This is research output only: no Prediction row is written and it does not
 * replace the existing production prediction engine.
 */
export async function GET(request: NextRequest, context: RouteContext) {
  const auth = await authenticateRequest(request)
  if (auth instanceof Response) return auth

  const limit = rateLimit(`intelligence-bayesian:${auth.user.id}`, 3, 60_000)
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Rate limited', retryAfterMs: limit.retryAfterMs },
      { status: 429 },
    )
  }

  try {
    const { matchId } = await context.params
    const evidence = await loadPreMatchForecastContext(db, matchId, new Date())

    try {
      const forecast = forecastBayesianPosteriorPredictive(evidence)
      return NextResponse.json({
        status: 'candidate-baseline',
        evidence,
        forecast,
        productionStatus: 'not-promoted',
      }, {
        headers: { 'Cache-Control': 'private, no-store' },
      })
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Bayesian posterior unavailable'
      const unavailable = reason.includes('posterior is unavailable')
        || reason.includes('Insufficient completed historical matches')
        || reason.includes('Insufficient historical goals')
      if (unavailable) {
        return NextResponse.json({
          status: 'unavailable',
          model: 'bayesian-posterior-predictive-v1',
          reason,
          evidence,
          forecast: null,
        }, {
          status: 409,
          headers: { 'Cache-Control': 'private, no-store' },
        })
      }
      throw error
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Forecast unavailable'
    const notFound = message === 'Match was not found or does not have a kickoff timestamp'
    const invalidWindow = message === 'Pre-match context can only be built before kickoff'
    return NextResponse.json(
      { error: notFound ? 'Match not found' : invalidWindow ? 'Pre-match forecast is not available after kickoff' : 'Bayesian forecast could not be computed' },
      { status: notFound ? 404 : invalidWindow ? 409 : 500 },
    )
  }
}

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
