import { NextResponse } from 'next/server'
import { db } from '@/lib/db'

// Public login-screen announcements are restricted to explicitly public messages.
export async function GET() {
  try {
    const now = new Date()
    const announcements = await db.announcement.findMany({
      where: {
        isActive: true,
        targetRole: 'all',
        OR: [{ expiresAt: null }, { expiresAt: { gte: now } }],
      },
      select: { id: true, title: true, content: true, type: true, createdAt: true, expiresAt: true },
      orderBy: { createdAt: 'desc' },
      take: 5,
    })
    return NextResponse.json(announcements, {
      headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300' },
    })
  } catch {
    return NextResponse.json([], { status: 200, headers: { 'Cache-Control': 'no-store' } })
  }
}