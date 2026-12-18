// ELASTICO — Secure Adversarial Isolation Matrix (SAIM) API
// File integrity auditing via SHA-256 hashing and Discord alerting

import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/rbac'
import { readdir, readFile } from 'fs/promises'
import path from 'path'
import crypto from 'crypto'

// ── File Discovery ─────────────────────────────────────────────────────────────

const CRITICAL_DIRECTORIES = [
  'src/app/api',
  'src/lib',
]

interface FileEntry {
  path: string
  hash: string
}

interface DiscoveredFile {
  relativePath: string
  absolutePath: string
}

async function discoverCriticalFiles(): Promise<DiscoveredFile[]> {
  const projectRoot = process.cwd()
  const files: DiscoveredFile[] = []
  // Keep root paths statically scoped so Next.js can trace only these folders.
  const apiRoot = path.join(projectRoot, 'src', 'app', 'api')
  const libRoot = path.join(projectRoot, 'src', 'lib')

  for (const fullPath of [apiRoot, libRoot]) {
    try {
      await collectFilesRecursive(fullPath, files, projectRoot)
    } catch {
      // Directory may not exist in this deployment — skip.
    }
  }

  return files
}

async function collectFilesRecursive(dirPath: string, files: DiscoveredFile[], rootPath: string): Promise<void> {
  const entries = await readdir(dirPath, { withFileTypes: true })
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name)
    if (entry.isDirectory()) {
      await collectFilesRecursive(fullPath, files, rootPath)
    } else if (entry.isFile() && (entry.name.endsWith('.ts') || entry.name.endsWith('.js'))) {
      files.push({ relativePath: path.relative(rootPath, fullPath), absolutePath: fullPath })
    }
  }
}

// ── Hash Calculation ───────────────────────────────────────────────────────────

async function calculateFileHash(absolutePath: string): Promise<string> {
  const content = await readFile(absolutePath, 'utf-8')
  return crypto.createHash('sha256').update(content).digest('hex')
}

async function hashAllFiles(): Promise<FileEntry[]> {
  const discoveredFiles = await discoverCriticalFiles()
  const results: FileEntry[] = []

  for (const file of discoveredFiles) {
    try {
      const hash = await calculateFileHash(file.absolutePath)
      results.push({ path: file.relativePath, hash })
    } catch {
      // Skip files that can't be read.
    }
  }

  return results
}

// ── Audit Action ───────────────────────────────────────────────────────────────

async function handleAudit() {
  const files = await hashAllFiles()
  return {
    files,
    timestamp: new Date().toISOString(),
    fileCount: files.length,
    integrityStatus: 'snapshot-only',
    baselineConfigured: false,
    verified: false,
  }
}

// ── POST Handler ───────────────────────────────────────────────────────────────

export async function POST(request: Request) {
  const authResult = await requireAdmin(request)
  if (authResult instanceof NextResponse) return authResult

  try {
    const body = await request.json()
    const { action } = body

    if (!action) {
      return NextResponse.json({ error: 'Missing required field: action' }, { status: 400 })
    }

    switch (action) {
      case 'audit': {
        const result = await handleAudit()
        return NextResponse.json({ success: true, action: 'audit', ...result })
      }

      case 'verify': {
        return NextResponse.json({
          success: false,
          action: 'verify',
          integrityStatus: 'snapshot-only',
          baselineConfigured: false,
          verified: false,
          error: 'Verification is unavailable until a separately trusted baseline is configured.',
        }, { status: 409 })
      }

      default:
        return NextResponse.json(
          { error: `Unknown action: ${action}. Use: audit, verify` },
          { status: 400 }
        )
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    return NextResponse.json({ error: `SAIM security check failed: ${message}` }, { status: 500 })
  }
}