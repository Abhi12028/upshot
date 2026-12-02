import { app, utilityProcess, type UtilityProcess } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { ModelName } from '../shared/types'

export type Segment = { start: number; end: number; text: string }

/* ---------- models ---------- */

// ponytail: dev layout (models/ in the project folder); packaged builds move to resources/ in phase 5
const MODELS: Record<ModelName, { dir: string; check: string; idleMs: number }> = {
  // live: 12x faster than real time on a throttled 4-core laptop, punctuated, sentence timings
  parakeet: { dir: 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8', check: 'encoder.int8.onnx', idleMs: 5 * 60_000 },
  // accuracy pass: cleanest transcript we measured; ~3.5x real time and 2 GB RAM, so unloaded quickly
  cohere: { dir: 'sherpa-onnx-cohere-transcribe-14-lang-int8-2026-04-01', check: 'encoder.int8.onnx', idleMs: 15_000 }
}
const modelDir = (m: ModelName) => join(app.getAppPath(), 'models', MODELS[m].dir)

export function modelProblem(m: ModelName): string | null {
  return existsSync(join(modelDir(m), MODELS[m].check)) ? null
    : 'Speech models aren\'t installed. Run ./scripts/setup-models.sh in the project folder, then restart Upshot.'
}

/* ---------- engine: one utility process per model ---------- */

class Engine {
  private proc: UtilityProcess | null = null
  private ready: Promise<void> | null = null
  private pending = new Map<number, { resolve: (s: Segment[]) => void; reject: (e: Error) => void }>()
  private nextId = 0
  private idle?: NodeJS.Timeout
  readonly model: ModelName

  constructor(model: ModelName) { this.model = model }

  start(): Promise<void> {
    this.ready ??= new Promise<void>((resolve, reject) => {
      const proc = utilityProcess.fork(join(__dirname, 'asr-worker.js'), [this.model, modelDir(this.model)], { serviceName: `Upshot speech (${this.model})` })
      this.proc = proc
      proc.on('message', (m: { type: string; id?: number; segments?: Segment[]; error?: string; message?: string }) => {
        if (m.type === 'ready') resolve()
        else if (m.type === 'failed') reject(new Error(`The speech model couldn't load: ${m.message}`))
        else if (m.type === 'result' && m.id != null) {
          const p = this.pending.get(m.id)
          this.pending.delete(m.id)
          if (m.error) p?.reject(new Error(m.error))
          else p?.resolve(m.segments ?? [])
        }
      })
      proc.on('exit', (code) => {
        if (this.proc !== proc) return
        this.proc = null
        this.ready = null
        const err = new Error(`The speech engine stopped unexpectedly (exit ${code}).`)
        reject(err)
        for (const p of this.pending.values()) p.reject(err)
        this.pending.clear()
      })
    })
    this.ready.catch(() => {})
    return this.ready
  }

  async transcribe(pcm: Int16Array): Promise<Segment[]> {
    clearTimeout(this.idle)
    await this.start()
    const samples = Float32Array.from(pcm, (v) => v / 32768)
    const id = this.nextId++
    try {
      return await new Promise<Segment[]>((resolve, reject) => {
        this.pending.set(id, { resolve, reject })
        this.proc!.postMessage({ id, pcm: samples })
      })
    } finally {
      if (!this.pending.size) this.idle = setTimeout(() => this.stop(), MODELS[this.model].idleMs)
    }
  }

  stop() {
    clearTimeout(this.idle)
    const p = this.proc
    this.proc = null
    this.ready = null
    p?.kill()
  }
}

const engines = new Map<ModelName, Engine>()
const engine = (m: ModelName) => engines.get(m) ?? engines.set(m, new Engine(m)).get(m)!

/** Loads a model ahead of time, e.g. when recording starts, so the first live line isn't delayed. */
export function warm(m: ModelName) {
  if (!modelProblem(m)) engine(m).start().catch(() => {})
}

/* ---------- scheduler ---------- */

/**
 * One transcription at a time across the app, highest priority first: live captions (0) always jump
 * ahead of accuracy passes (1). Two at once on a 4-core laptop just makes both slow.
 */
type Job = { priority: number; seq: number; model: ModelName; pcm: Int16Array; resolve: (s: Segment[]) => void; reject: (e: unknown) => void }
const queue: Job[] = []
let busy = false
let seq = 0

export function transcribe(model: ModelName, pcm: Int16Array, priority: number): Promise<Segment[]> {
  return new Promise((resolve, reject) => {
    queue.push({ priority, model, pcm, seq: seq++, resolve, reject })
    pump()
  })
}

function pump() {
  if (busy || !queue.length) return
  queue.sort((a, b) => a.priority - b.priority || a.seq - b.seq)
  const job = queue.shift()!
  busy = true
  engine(job.model).transcribe(job.pcm).then(job.resolve, job.reject).finally(() => { busy = false; pump() })
}

export function shutdown() {
  for (const e of engines.values()) e.stop()
  holder?.kill()
}

/* Accuracy passes ask the desktop for its performance power profile while they run (1.3-2.3x faster
   on a laptop in quiet mode, measured). power-profiles-daemon holds it only while our holder process
   lives, so a crash can never leave the laptop stuck in performance mode. No daemon = no-op. */
let holder: ChildProcess | null = null
let holds = 0
export function boost(): () => void {
  if (holds++ === 0) {
    holder = spawn('powerprofilesctl', ['launch', '-p', 'performance', '-r', 'Transcribing a meeting', '-i', 'Upshot', '--', 'sleep', 'infinity'], { stdio: 'ignore' })
    holder.on('error', () => (holder = null))
  }
  let released = false
  return () => {
    if (released) return
    released = true
    if (--holds === 0) { holder?.kill(); holder = null }
  }
}
