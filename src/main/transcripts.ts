import { closeSync, openSync, readFileSync, readSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Chunker, type Clip } from './chunker'
import * as meetings from './meetings'
import { boost, transcribe } from './speech'
import { readSamples } from './wav'
import { engineProblem, type Segment } from './whisper'
import type { Line, ModelName, Track, Transcript, TxClip, TxState, TxStatus } from '../shared/types'

const LIVE: ModelName = 'base.en' // 3x faster than real time on a throttled 4-core laptop
const FINAL: ModelName = 'small.en' // noticeably more accurate; runs after the call
const MS_PER_SAMPLE = 1 / 16 // 16 kHz

let notify: (id: string, s: TxState) => void = () => {}
export const onUpdate = (fn: typeof notify) => { notify = fn }
let finished: (id: string) => void = () => {}
/** Fires as soon as a meeting has a usable transcript: right after a live call drains (the accuracy
 *  pass then continues in the background), or when a recording has been transcribed from scratch. */
export const onFinished = (fn: typeof finished) => { finished = fn }

const sessions = new Map<string, Session>()
const file = (id: string) => join(meetings.dir(id), 'transcript.json')

function load(id: string): Transcript | null {
  try { return JSON.parse(readFileSync(file(id), 'utf8')) } catch { return null }
}

/* ---------- filters ---------- */

// Whisper's stock inventions on noise or music; real speech rarely produces exactly these.
const JUNK = /^(\[[^\]]*\]|\([^)]*\)|[♪♫\s]+|you\.?|\.+|-+|thanks for watching!?|subtitles by .*|thank you for watching\.?)$/i
const keep = (s: Segment) => !!s.text && !JUNK.test(s.text) && !(s.noSpeech > 0.6 && s.logprob < -1)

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

  /** Context for whisper: what this speaker said just before the clip. Never the clip's own earlier
   *  (live) text, or whisper copies its rough style: no capitals, no punctuation. */
  private prompt(clip: TxClip) {
    for (let i = this.t.lines.length - 1; i >= 0; i--) {
      const l = this.t.lines[i]
      if (l.track === clip.track && l.clipId !== clip.id && l.startMs < clip.startMs) return l.text.slice(-200)
    }
    return ''
  }

  /** Replaces a clip's lines with fresh engine output (live pass, then again after the accuracy pass). */
  private apply(clip: TxClip, segs: Segment[]) {
    let lines = this.t.lines.filter((l) => l.clipId !== clip.id)
    let prev = ''
    for (const s of segs) {
      // whisper sometimes loops on audio cut mid-word: a repeated line, or one timed past the clip's end
      if (!keep(s) || s.text === prev || clip.startMs + s.start * 1000 >= clip.endMs) continue
      prev = s.text
      const line: Line = { clipId: clip.id, track: clip.track, startMs: clip.startMs + Math.round(s.start * 1000), endMs: clip.startMs + Math.round(s.end * 1000), text: s.text }
      if (line.track === 'you' && lines.some((o) => o.track === 'them' && isEcho(o, line))) continue
      if (line.track === 'them') lines = lines.filter((o) => !(o.track === 'you' && isEcho(line, o)))
      lines.push(line)
    }
    this.t.lines = lines.sort((a, b) => a.startMs - b.startMs)
  }

  async run(clip: TxClip, pcm: Int16Array, model: ModelName, priority: number) {
    try {
      const segs = await transcribe(model, pcm, { priority, prompt: () => this.prompt(clip) })
      this.apply(clip, segs)
      this.save()
    } catch (e) {
      this.set({ message: (e as Error).message })
    }
  }

  /** Re-runs every clip with the accurate model, reading audio back from the saved tracks. */
  async pass(phase: 'refining' | 'transcribing') {
    const problem = engineProblem(FINAL)
    if (problem) return this.set({ phase: 'idle', message: phase === 'transcribing' ? problem : undefined })
    const clips = [...this.t.clips].sort((a, b) => a.startMs - b.startMs)
    this.set({ phase, done: 0, total: clips.length, message: undefined })
    const release = boost()
    try {
      for (const [i, c] of clips.entries()) {
        const pcm = readSamples(join(meetings.dir(this.id), `${c.track}.wav`), Math.round(c.startMs / MS_PER_SAMPLE), Math.round((c.endMs - c.startMs) / MS_PER_SAMPLE))
        await this.run(c, pcm, FINAL, 1)
        this.set({ done: i + 1 })
      }
    } finally {
      release()
    }
    this.t.model = FINAL
    this.t.refined = true
    this.save()
    this.set({ phase: 'idle', done: 0, total: 0 })
    if (phase === 'transcribing') finished(this.id)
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
  const problem = engineProblem(LIVE)
  s.set({ phase: 'live', message: problem ?? undefined })
  const inflight = new Set<Promise<void>>()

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
      finished(id) // notes don't wait for the accuracy pass; live text is good enough for Claude
      await s.pass('refining')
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
