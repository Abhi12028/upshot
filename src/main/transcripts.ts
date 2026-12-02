import { closeSync, openSync, readFileSync, readSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Chunker, type Clip } from './chunker'
import * as meetings from './meetings'
import { boost, modelProblem, transcribe, type Segment } from './speech'
import { readSamples } from './wav'
import type { Line, ModelName, Track, Transcript, TxClip, TxState, TxStatus } from '../shared/types'

const LIVE: ModelName = 'parakeet' // 12x faster than real time on a throttled 4-core laptop, punctuated
const FINAL: ModelName = 'cohere' // cleanest transcript we measured on real meetings; ~3.5x real time
const MS_PER_SAMPLE = 1 / 16 // 16 kHz

let notify: (id: string, s: TxState) => void = () => {}
export const onUpdate = (fn: typeof notify) => { notify = fn }
let finished: (id: string) => void = () => {}
/** Fires when a meeting's final, accurate transcript is ready (AI notes are written from it). */
export const onFinished = (fn: typeof finished) => { finished = fn }

const sessions = new Map<string, Session>()
const file = (id: string) => join(meetings.dir(id), 'transcript.json')

function load(id: string): Transcript | null {
  try { return JSON.parse(readFileSync(file(id), 'utf8')) } catch { return null }
}

/* ---------- filters ---------- */

// Stock inventions on noise or music; real speech rarely produces exactly these.
const JUNK = /^(\[[^\]]*\]|\([^)]*\)|[♪♫\s]+|\.+|-+|thanks for watching!?|subtitles by .*)$/i
const keep = (s: Segment) => !!s.text && !JUNK.test(s.text)

const words = (s: string) => s.toLowerCase().match(/[a-z0-9']+/g) ?? []
/** On speakers (no headphones) the mic hears the other side too; that copy on the You track is an echo. */
export function isEcho(them: Pick<Line, 'startMs' | 'text'>, you: Pick<Line, 'startMs' | 'text'>) {
  if (Math.abs(them.startMs - you.startMs) > 2500) return false
  const a = new Set(words(them.text)), b = words(you.text)
  if (a.size < 3 || b.length < 3) return false
  return b.filter((w) => a.has(w)).length / Math.min(a.size, b.length) >= 0.6
}

/* ---------- session ---------- */

class Session {
  readonly id: string
  t: Transcript
  status: TxStatus = { phase: 'idle', pending: 0, done: 0, total: 0 }
  private nextId: number

  constructor(id: string, t?: Transcript | null) {
    this.id = id
    this.t = t ?? { model: LIVE, clips: [], lines: [], refined: false }
    this.nextId = this.t.clips.reduce((m, c) => Math.max(m, c.id + 1), 0)
    sessions.set(id, this)
  }

  set(p: Partial<TxStatus>) {
    this.status = { ...this.status, ...p }
    notify(this.id, { transcript: this.t, status: this.status })
  }

  save() {
    const tmp = file(this.id) + '.tmp'
    writeFileSync(tmp, JSON.stringify(this.t))
    renameSync(tmp, file(this.id))
  }

  register(track: Track, startSample: number, samples: number): TxClip {
    const c = { id: this.nextId++, track, startMs: Math.round(startSample * MS_PER_SAMPLE), endMs: Math.round((startSample + samples) * MS_PER_SAMPLE) }
    this.t.clips.push(c)
    return c
  }

  /** Replaces a clip's lines with fresh engine output (live pass, then again after the accuracy pass). */
  private apply(clip: TxClip, segs: Segment[]) {
    let lines = this.t.lines.filter((l) => l.clipId !== clip.id)
    let prev = ''
    for (const s of segs) {
      // models can loop on audio cut mid-word: a repeated line, or one timed past the clip's end
      if (!keep(s) || s.text === prev || clip.startMs + s.start * 1000 >= clip.endMs) continue
      prev = s.text
      const line: Line = { clipId: clip.id, track: clip.track, startMs: clip.startMs + Math.round(s.start * 1000), endMs: clip.startMs + Math.round(s.end * 1000), text: s.text }
      if (line.track === 'you' && lines.some((o) => o.track === 'them' && isEcho(o, line))) continue
      if (line.track === 'them') lines = lines.filter((o) => !(o.track === 'you' && isEcho(line, o)))
      lines.push(line)
    }
    this.t.lines = lines.sort((a, b) => a.startMs - b.startMs)
  }

  private pcm(c: TxClip) {
    return readSamples(join(meetings.dir(this.id), `${c.track}.wav`), Math.round(c.startMs / MS_PER_SAMPLE), Math.round((c.endMs - c.startMs) / MS_PER_SAMPLE))
  }

  /** Recordings with no live transcript get a quick Parakeet pass first (12x real time), as the noise gate. */
  private async gate() {
    for (const c of this.t.clips) await this.run(c, this.pcm(c), LIVE, 1)
  }

  /** Returns false if the engine failed (the clip keeps its previous lines). */
  async run(clip: TxClip, pcm: Int16Array, model: ModelName, priority: number): Promise<boolean> {
    try {
      const segs = await transcribe(model, pcm, priority)
      this.apply(clip, segs)
      this.save()
      return true
    } catch (e) {
      this.set({ message: (e as Error).message })
      return false
    }
  }

  /** Re-runs every clip with the accurate model, reading audio back from the saved tracks. */
  async pass(phase: 'refining' | 'transcribing') {
    const problem = modelProblem(FINAL)
    if (problem) {
      this.set({ phase: 'idle', message: phase === 'transcribing' ? problem : undefined })
      if (phase === 'refining') finished(this.id) // no accurate model: notes come from the live transcript
      return
    }
    // Cohere, like Whisper, can invent "Thank you." on a noise blip. Parakeet almost never does, so it is
    // the gate: only clips where the live model heard words get the accuracy pass.
    if (phase === 'transcribing') await this.gate()
    const heard = new Set(this.t.lines.map((l) => l.clipId))
    const clips = this.t.clips.filter((c) => heard.has(c.id)).sort((a, b) => a.startMs - b.startMs)
    const totalMs = clips.reduce((n, c) => n + c.endMs - c.startMs, 0)
    this.set({ phase, done: 0, total: clips.length, etaSec: undefined, message: undefined })
    const release = boost()
    const t0 = Date.now()
    let doneMs = 0, failed = 0
    try {
      for (const [i, c] of clips.entries()) {
        if (!(await this.run(c, this.pcm(c), FINAL, 1))) failed++
        doneMs += c.endMs - c.startMs
        // time left = remaining speech x the speed measured so far in this pass
        this.set({ done: i + 1, etaSec: Math.round(((totalMs - doneMs) * (Date.now() - t0)) / Math.max(doneMs, 1) / 1000) })
      }
    } finally {
      release()
    }
    // only call it refined if the engine actually ran; otherwise the next launch tries again
    if (!failed || failed < clips.length) { this.t.model = FINAL; this.t.refined = true; this.save() }
    this.set({ phase: 'idle', done: 0, total: 0, etaSec: undefined })
    finished(this.id)
  }
}

/* ---------- public ---------- */

export function get(id: string): TxState {
  const s = sessions.get(id)
  if (s) return { transcript: s.t, status: s.status }
  return { transcript: load(id), status: { phase: 'idle', pending: 0, done: 0, total: 0 } }
}

/** Starts live transcription for a recording; returns the sink the recorder feeds clips into. */
export function startLive(id: string) {
  const s = new Session(id)
  s.save()
  const problem = modelProblem(LIVE)
  s.set({ phase: 'live', message: problem ?? undefined })
  const inflight = new Set<Promise<unknown>>()

  return {
    clip(track: Track, clip: Clip) {
      if (problem) return
      const c = s.register(track, clip.startSample, clip.pcm.length)
      s.set({ pending: s.status.pending + 1 })
      const p = s.run(c, clip.pcm, LIVE, 0).finally(() => { inflight.delete(p); s.set({ pending: s.status.pending - 1 }) })
      inflight.add(p)
    },
    /** Call after the recorder has stopped: drains the live queue, then starts the accuracy pass. */
    async finish() {
      s.set({ phase: 'finishing' })
      while (inflight.size) await Promise.allSettled([...inflight])
      s.save()
      await s.pass('refining') // AI notes follow once the accurate transcript is ready
    }
  }
}

/** Splits a saved recording into clips and transcribes it with the accurate model. */
export async function transcribeRecording(id: string) {
  const busy = sessions.get(id)
  if (busy && busy.status.phase !== 'idle') return
  const s = new Session(id)
  for (const track of ['you', 'them'] as const) {
    const chunker = new Chunker((c) => s.register(track, c.startSample, c.pcm.length))
    // ponytail: reads the track in 1 MB steps on the main thread (~50 ms per hour of audio)
    let fd: number
    try { fd = openSync(join(meetings.dir(id), `${track}.wav`), 'r') } catch { continue }
    const buf = Buffer.alloc(1 << 20)
    for (let pos = 44, n; (n = readSync(fd, buf, 0, buf.length, pos)) > 0; pos += n) chunker.feed(buf.subarray(0, n))
    closeSync(fd)
    chunker.flush()
  }
  s.save()
  await s.pass('transcribing')
}

/** At launch: re-transcribe meetings cut off by a crash, and finish accuracy passes that were interrupted. */
export function resume(interrupted: string[]) {
  const queue: (() => Promise<void>)[] = interrupted.map((id) => () => transcribeRecording(id))
  for (const m of meetings.list()) {
    if (interrupted.includes(m.id) || m.status !== 'done') continue
    const t = load(m.id)
    if (t && !t.refined) queue.push(() => new Session(m.id, t).pass('refining'))
  }
  queue.reduce((p, job) => p.then(job), Promise.resolve())
}
