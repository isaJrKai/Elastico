import { NextRequest, NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth'
import { rateLimit } from '@/lib/rate-limit'
import { db } from '@/lib/db'
import { fetchLiveFixtures } from '@/lib/api-sports'
import { loadPreMatchForecastContext } from '@/lib/forecast-context'
import {
  forecastLiveMatch,
  gammaRatePriorFromMoments,
  type LiveMatchPeriod,
} from '@/lib/live-probability-engine'

interface RouteContext {
  params: Promise<{ matchId: string }>
}

const LIVE_STATUSES: Record<string, LiveMatchPeriod> = {
  '1H': 'first-half',
  HT: 'half-time',
  '2H': 'second-half',
}

/**
 * GET /api/intelligence/live/[matchId]/forecast
 *
 * Research-only in-play probability baseline:
 * 1. Reconstruct a pre-kickoff Bayesian goal-rate prior from point-in-time history.
 * 2. Fetch the current API-Sports live fixture without the normal 120s cache.
 * 3. Update each goal-rate posterior with the live score and elapsed exposure.
 * 4. Return regulation-time 1X2, totals, BTTS and scoreline distributions.
 *
 * No database writes, prediction records, staking advice or production promotion.
 */
export async function GET(request: NextRequest, context: RouteContext) {
  const auth = await authenticateRequest(request)
  if (auth instanceof Response) return auth
  if (auth.user.role !== 'admin') {
    return NextResponse.json({ error: 'This research endpoint is restricted to administrators.' }, { status: 403 })
  }

  // Direct provider polling is only for controlled research; the shared collector is a later stage.
  const limit = rateLimit('intelligence-live-forecast:' + auth.user.id, 1, 60_000)
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Rate limited', retryAfterMs: limit.retryAfterMs },
      { status: 429 },
    )
  }

  try {
    const { matchId } = await context.params
    const target = await db.match.findUnique({
      where: { id: matchId },
      include: { homeTeam: true, awayTeam: true },
    })

    if (!target || !target.date) {
      return NextResponse.json({ status: 'unavailable', reason: 'Fixture or kickoff timestamp not found.' }, { status: 404 })
    }

    if (target.source !== 'api-sports' || !target.sourceId || !/^\d+$/.test(target.sourceId)) {
      return NextResponse.json({
        status: 'unavailable',
        reason: 'The first live adapter requires a canonical API-Sports fixture identity.',
      }, { status: 409 })
    }

    const preKickoffAsOf = new Date(target.date.getTime() - 1)
    const priorContext = await loadPreMatchForecastContext(db, matchId, preKickoffAsOf)
    const strength = priorContext.bayesianStrength

    if (!strength || strength.status !== 'candidate' || !strength.diagnostics.converged
      || strength.expectedGoals.home === null
      || strength.expectedGoals.away === null
      || strength.expectedGoals.homeParameterVariance === null
      || strength.expectedGoals.awayParameterVariance === null) {
      return NextResponse.json({
        status: 'unavailable',
        model: 'gamma-poisson-inplay-score-only-v1',
        reason: priorContext.bayesianStrengthReason || 'A point-in-time pre-match goal-rate prior is unavailable.',
        missing: priorContext.missing,
        priorDiagnostics: strength?.diagnostics ?? null,
      }, {
        status: 409,
        headers: { 'Cache-Control': 'private, no-store' },
      })
    }

    const [liveFixtures] = await Promise.all([fetchLiveFixtures()])
    const providerFixture = liveFixtures.find(fixture => String(fixture.id) === target.sourceId)

    if (!providerFixture) {
      return NextResponse.json({
        status: 'not-live',
        reason: 'The provider did not return this fixture in its current live-fixture feed.',
        provider: 'api-sports',
      }, {
        status: 409,
        headers: { 'Cache-Control': 'private, no-store' },
      })
    }

    const expectedHomeSourceId = target.homeTeam.sourceId || target.homeTeam.externalId
    const expectedAwaySourceId = target.awayTeam.sourceId || target.awayTeam.externalId
    if (String(providerFixture.teams.home.id) !== String(expectedHomeSourceId)
      || String(providerFixture.teams.away.id) !== String(expectedAwaySourceId)) {
      return NextResponse.json({
        status: 'unavailable',
        reason: 'The live provider fixture team identities do not match the stored canonical fixture.',
      }, {
        status: 409,
        headers: { 'Cache-Control': 'private, no-store' },
      })
    }

    const period = LIVE_STATUSES[providerFixture.status.short]
    if (!period) {
      return NextResponse.json({
        status: 'unsupported-live-period',
        reason: 'The initial live probability baseline supports regulation first half, halftime and second half only.',
        providerStatus: providerFixture.status.short,
      }, {
        status: 409,
        headers: { 'Cache-Control': 'private, no-store' },
      })
    }

    const minute = providerFixture.status.elapsed
    const homeGoals = providerFixture.goals.home
    const awayGoals = providerFixture.goals.away
    if (!Number.isInteger(minute) || minute === null
      || homeGoals === null || awayGoals === null) {
      return NextResponse.json({
        status: 'unavailable',
        reason: 'The live provider response did not contain a complete elapsed-minute and score observation.',
      }, {
        status: 409,
        headers: { 'Cache-Control': 'private, no-store' },
      })
    }

    if (minute > 90) {
      return NextResponse.json({
        status: 'unsupported-stoppage-time',
        reason: 'The initial baseline does not model second-half stoppage time beyond minute 90 or extra time.',
        providerMinute: minute,
      }, {
        status: 409,
        headers: { 'Cache-Control': 'private, no-store' },
      })
    }

    const homeMoments = gammaRatePriorFromMoments({
      mean: strength.expectedGoals.home,
      variance: strength.expectedGoals.homeParameterVariance,
    })
    const awayMoments = gammaRatePriorFromMoments({
      mean: strength.expectedGoals.away,
      variance: strength.expectedGoals.awayParameterVariance,
    })

    const capturedAt = new Date().toISOString()
    const forecast = forecastLiveMatch({
      fixtureId: target.id,
      kickoffAt: target.date.toISOString(),
      asOf: capturedAt,
      homeTeamId: target.homeTeamId,
      awayTeamId: target.awayTeamId,
      homePrior: {
        fixtureId: target.id,
        teamId: target.homeTeamId,
        ...homeMoments,
        asOf: priorContext.asOf,
        sourceModel: strength.method,
        calibrationStatus: 'candidate',
      },
      awayPrior: {
        fixtureId: target.id,
        teamId: target.awayTeamId,
        ...awayMoments,
        asOf: priorContext.asOf,
        sourceModel: strength.method,
        calibrationStatus: 'candidate',
      },
      observation: {
        fixtureId: target.id,
        provider: 'api-sports',
        providerFixtureId: String(providerFixture.id),
        capturedAt,
        period,
        minute,
        homeGoals,
        awayGoals,
      },
    })

    return NextResponse.json({
      status: 'candidate',
      forecast,
      context: {
        fixture: priorContext.match,
        priorModel: strength.method,
        trainingMatches: strength.trainingMatchCount,
        effectiveSampleWeight: strength.effectiveSampleWeight,
        posteriorConverged: strength.diagnostics.converged,
        preKickoffAsOf: priorContext.asOf,
        xgInputsAvailable: priorContext.home.xgPerGame.value !== null
          && priorContext.away.xgPerGame.value !== null,
      },
      productionStatus: 'not-promoted',
    }, {
      headers: { 'Cache-Control': 'private, no-store' },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown live forecast failure'
    console.error('[Intelligence/LiveForecast] Failed:', message)
    return NextResponse.json({
      status: 'unavailable',
      error: 'Live probability forecast could not be computed.',
    }, { status: 502 })
  }
}

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
