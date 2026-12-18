import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { generateToken, hashSessionToken, hasValidCookieRequestOrigin, toPublicUser } from '@/lib/auth'
import { rateLimit } from '@/lib/rate-limit'

const DEMO_PLANS = new Set(['free', 'pro', 'elite'])
const ROLE_DISPLAY: Record<string, string> = { free: 'Free', pro: 'Pro', elite: 'Elite' }

export async function POST(request: NextRequest) {
  if (process.env.NODE_ENV === 'production') {
    return NextResponse.json({ error: 'Not found' }, { status: 404, headers: { 'Cache-Control': 'no-store' } })
  }

  const origin = request.headers.get('origin')
  if (origin && !hasValidCookieRequestOrigin(request)) {
    return NextResponse.json({ error: 'Invalid request origin' }, { status: 403 })
  }

  try {
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
    const { allowed } = rateLimit('demo:' + ip, 5, 60_000)
    if (!allowed) return NextResponse.json({ error: 'Too many requests' }, { status: 429 })

    const body: unknown = await request.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Invalid demo account' }, { status: 400 })
    }
    const payload = body as Record<string, unknown>
    const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : ''
    const plan = typeof payload.role === 'string' ? payload.role.toLowerCase() : ''
    const password = payload.password
    if (!email || email.length > 254 || !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email) || !DEMO_PLANS.has(plan)) {
      return NextResponse.json({ error: 'Invalid demo account' }, { status: 400 })
    }
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
      return NextResponse.json({ error: 'Password must be between 8 and 128 characters' }, { status: 400 })
    }

    const existing = await db.user.findUnique({ where: { email } })
    if (existing) return NextResponse.json({ error: 'Account already exists; use normal sign-in' }, { status: 409 })

    const { hash } = await import('bcryptjs')
    const passwordHash = await hash(password, 10)
    const { user, token } = await db.$transaction(async tx => {
      const createdUser = await tx.user.create({
        data: { email, name: 'Demo ' + ROLE_DISPLAY[plan] + ' User', passwordHash, role: 'user', plan },
      })
      const createdToken = generateToken({ userId: createdUser.id, email: createdUser.email, role: 'user', plan })
      await tx.session.create({
        data: {
          userId: createdUser.id,
          token: hashSessionToken(createdToken),
          ipAddress: ip === 'unknown' ? undefined : ip,
          userAgent: request.headers.get('user-agent') || undefined,
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        },
      })
      return { user: createdUser, token: createdToken }
    })

    const response = NextResponse.json({ user: toPublicUser(user) }, { status: 201, headers: { 'Cache-Control': 'no-store' } })
    response.cookies.set('elastico_session', token, {
      httpOnly: true,
      secure: false, // This endpoint is disabled in production.
      sameSite: 'lax',
      path: '/',
      maxAge: 7 * 24 * 60 * 60,
    })
    return response
  } catch (error) {
    console.error('[Demo Login]', error)
    return NextResponse.json({ error: 'Demo login failed' }, { status: 500 })
  }
}