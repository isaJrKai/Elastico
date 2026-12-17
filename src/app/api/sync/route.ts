import { NextRequest, NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth'
import { rateLimit } from '@/lib/rate-limit'

/**
 * GET /api/sync — Returns the current sync service contract.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateRequest(request)
    if (auth instanceof Response) return auth

    return NextResponse.json({
      status: 'ok',
      message: 'Fixture sync is available immediately. Standings, teams, players, odds and analytical enrichment run as separate scheduled tasks.',
      tasks: ['fixtures', 'standings', 'teams', 'players', 'odds', 'understat-pl', 'understat-liga', 'understat-sa', 'understat-bl', 'understat-l1'],
    })
  } catch (error) {
    console.error('[SYNC] Status check failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

/**
 * POST /api/sync — Allows administrators to trigger one bounded sync task.
 * The default task is fixtures; pass ?task=standings, teams, players, odds,
 * or one of the understat-* tasks for a specific job.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateRequest(request)
    if (auth instanceof Response) return auth
    if (auth.user.role !== 'admin') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const rate = rateLimit(`manual-sync:${auth.user.id}`, 2, 60_000)
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Sync is temporarily rate limited', retryAfterMs: rate.retryAfterMs },
        { status: 429 },
      )
    }

    const task = request.nextUrl.searchParams.get('task') || 'fixtures'
    const cronSecret = process.env.CRON_SECRET
    if (!cronSecret || cronSecret.length < 32) {
      return NextResponse.json({ error: 'Sync service is not configured' }, { status: 503 })
    }

    const internalUrl = new URL('http://internal/api/cron/sync')
    internalUrl.searchParams.set('task', task)
    const internalRequest = new NextRequest(internalUrl, {
      headers: { 'x-cron-secret': cronSecret },
    })

    const { runSyncTask } = await import('@/app/api/cron/sync/route')
    return await runSyncTask(internalRequest, task)
  } catch (error) {
    console.error('[SYNC/POST] Manual sync failed:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Sync failed' },
      { status: 500 },
    )
  }
}
