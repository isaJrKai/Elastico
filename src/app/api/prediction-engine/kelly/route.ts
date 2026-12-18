import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth'
import { rateLimit } from '@/lib/rate-limit'

/**
 * Kelly stake sizing is intentionally disabled until the underlying prediction
 * probabilities pass independent chronological validation and calibration.
 * Input validation alone does not make an unvalidated probability suitable
 * for bankroll or wagering recommendations.
 */
export async function POST(request: Request) {
  const auth = await authenticateRequest(request)
  if (auth instanceof Response) return auth

  const rl = rateLimit(`kelly:${auth.user.id}`, 20, 60_000)
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Rate limited', retryAfterMs: rl.retryAfterMs }, { status: 429 })
  }

  return NextResponse.json({
    success: false,
    enabled: false,
    modelStatus: 'not-yet-independently-validated',
    error: 'Kelly stake sizing is disabled until the prediction model passes chronological out-of-sample validation and calibration checks.',
  }, { status: 503 })
}
