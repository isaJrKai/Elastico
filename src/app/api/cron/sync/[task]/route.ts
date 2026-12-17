import { NextRequest } from 'next/server'
import { runSyncTask } from '../route'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

type RouteContext = {
  params: Promise<{ task: string }>
}

/** One scheduled ingestion task per invocation, never the whole pipeline. */
export async function GET(request: NextRequest, context: RouteContext) {
  const { task } = await context.params
  return runSyncTask(request, task)
}
