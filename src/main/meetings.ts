import { app } from 'electron'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { mixWavs, repairHeader } from './wav'
import type { Meeting } from '../shared/types'

// ponytail: one folder + meta.json per meeting; moves to SQLite + FTS5 when search lands (phase 4)
const root = () => join(app.getPath('userData'), 'meetings')
export const validId = (id: unknown): id is string => typeof id === 'string' && /^[\w-]+$/.test(id)
export const dir = (id: string) => join(root(), id)

function read(id: string): Meeting | null {
  try { return JSON.parse(readFileSync(join(dir(id), 'meta.json'), 'utf8')) } catch { return null }
}

function write(m: Meeting): Meeting {
  const tmp = join(dir(m.id), 'meta.json.tmp')
  writeFileSync(tmp, JSON.stringify(m, null, 2))
  renameSync(tmp, join(dir(m.id), 'meta.json')) // atomic: a crash never leaves half a file
  return m
}

export function list(): Meeting[] {
  mkdirSync(root(), { recursive: true })
  return readdirSync(root()).flatMap((id) => read(id) ?? []).sort((a, b) => b.startedAt - a.startedAt)
}

export function create(): Meeting {
  const now = new Date()
  const id = now.toISOString().replace(/[:.]/g, '-')
  mkdirSync(dir(id), { recursive: true })
  return write({ id, title: '', notes: '', startedAt: now.getTime(), status: 'recording' })
}

export function update(id: string, patch: Partial<Meeting>): Meeting | null {
  const m = read(id)
  return m ? write({ ...m, ...patch, id }) : null
}

export function remove(id: string) {
  rmSync(dir(id), { recursive: true, force: true })
}

/** Turns the two raw tracks into one playable file and marks the meeting done. */
export function finish(id: string, endedAt = Date.now()): Meeting | null {
  const d = dir(id)
  const durationMs = mixWavs(join(d, 'you.wav'), join(d, 'them.wav'), join(d, 'mixed.wav'))
  return update(id, { status: 'done', endedAt, durationMs })
}

/** A meeting still marked "recording" at launch means the app was killed mid-call: salvage it.
 *  Returns the salvaged ids so their transcripts can be rebuilt. */
export function recoverInterrupted(): string[] {
  const salvaged: string[] = []
  for (const m of list()) {
    if (m.status !== 'recording') continue
    const d = dir(m.id)
    for (const f of ['you.wav', 'them.wav']) if (existsSync(join(d, f))) repairHeader(join(d, f))
    try { finish(m.id); salvaged.push(m.id) } catch { remove(m.id) } // no audio at all: nothing to keep
  }
  return salvaged
}
