import { spawn, type ChildProcess } from 'node:child_process'
import { WhisperServer, type Segment } from './whisper'
import type { ModelName } from '../shared/types'

/**
 * One transcription at a time across the whole app, highest priority first. Running two at once on a
 * 4-core laptop just makes both slow; this way live captions (priority 0) always jump ahead of
 * after-call accuracy passes (priority 1).
 */
type Job = {
  priority: number; seq: number; model: ModelName; pcm: Int16Array
  prompt: () => string // read when the job runs, so it sees the line transcribed just before it
  resolve: (s: Segment[]) => void; reject: (e: unknown) => void
}

const servers = new Map<ModelName, WhisperServer>()
const queue: Job[] = []
let busy = false
let seq = 0
let idleTimer: NodeJS.Timeout | undefined
const IDLE_MS = 90_000 // free the model's RAM (~0.2-0.5 GB) when nothing has run for a while

export function transcribe(model: ModelName, pcm: Int16Array,
  opts: { priority: number; prompt: () => string }): Promise<Segment[]> {
  return new Promise((resolve, reject) => {
    queue.push({ ...opts, model, pcm, seq: seq++, resolve, reject })
    pump()
  })
}

function pump() {
  if (busy || !queue.length) return
  clearTimeout(idleTimer)
  queue.sort((a, b) => a.priority - b.priority || a.seq - b.seq)
  const job = queue.shift()!
  busy = true
  let server = servers.get(job.model)
  if (!server) servers.set(job.model, (server = new WhisperServer(job.model)))
  server.transcribe(job.pcm, job.prompt())
    .then(job.resolve, job.reject)
    .finally(() => {
      busy = false
      if (!queue.length) idleTimer = setTimeout(shutdown, IDLE_MS)
      pump()
    })
}

export function shutdown() {
  for (const s of servers.values()) s.stop()
  holder?.kill()
}

/* Background passes ask the desktop for its performance power profile while they run (2.3x faster on
   a laptop in quiet mode, measured). power-profiles-daemon holds it only while our holder process lives,
   so a crash can never leave the laptop stuck in performance mode. No daemon = no-op. */
let holder: ChildProcess | null = null
let holds = 0
export function boost(): () => void {
  if (holds++ === 0) {
    holder = spawn('powerprofilesctl', ['launch', '-p', 'performance', '-r', 'Transcribing a meeting', '-i', 'NotesTaker', '--', 'sleep', 'infinity'], { stdio: 'ignore' })
    holder.on('error', () => (holder = null))
  }
  let released = false
  return () => {
    if (released) return
    released = true
    if (--holds === 0) { holder?.kill(); holder = null }
  }
}
