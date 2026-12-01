import { app } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createServer } from 'node:net'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import { RATE, wavHeader } from './wav'
import type { ModelName } from '../shared/types'

export type Segment = { start: number; end: number; text: string; noSpeech: number; logprob: number }

// ponytail: dev layout (vendor/ + models/ in the project folder); packaged builds move to resources/ in phase 5
const root = () => app.getAppPath()
const serverPath = () => join(root(), 'vendor/whisper/whisper-server')
const modelPath = (m: ModelName) => join(root(), `models/ggml-${m}-q5_1.bin`)

export function engineProblem(m: ModelName): string | null {
  if (!existsSync(serverPath()))
    return 'The speech engine isn\'t installed. Run ./scripts/setup-whisper.sh in the project folder, then restart NotesTaker.'
  if (!existsSync(modelPath(m)))
    return `The ${m} speech model is missing. Run MODEL=${m}-q5_1 ./scripts/setup-whisper.sh, then restart NotesTaker.`
  return null
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer()
    s.once('error', reject)
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number }
      s.close(() => resolve(port))
    })
  })
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** whisper.cpp's HTTP server, kept running so the model stays loaded between clips. */
export class WhisperServer {
  private proc: ChildProcess | null = null
  private port = 0
  private ready: Promise<void> | null = null
  readonly model: ModelName

  constructor(model: ModelName) { this.model = model }

  private start(): Promise<void> {
    this.ready ??= (async () => {
      this.port = await freePort()
      const threads = String(Math.max(1, Math.min(4, Math.floor(availableParallelism() / 2)))) // physical cores
      const proc = spawn(serverPath(), ['-m', modelPath(this.model), '--host', '127.0.0.1', '--port', String(this.port), '-t', threads],
        { stdio: ['ignore', 'ignore', 'pipe'] })
      this.proc = proc
      let log = ''
      proc.stderr!.on('data', (d) => (log = (log + d).slice(-1500)))
      const died = new Promise<never>((_, reject) => proc.once('exit', (code) =>
        reject(new Error(`The speech engine stopped (exit ${code}). ${log.trim().split('\n').at(-1) ?? ''}`))))
      died.catch(() => {})
      proc.once('exit', () => { if (this.proc === proc) { this.proc = null; this.ready = null } })
      const healthy = (async () => {
        for (let i = 0; i < 150; i++) { // model load takes ~0.3-2 s; give it 30 s on slow disks
          try { if ((await fetch(`http://127.0.0.1:${this.port}/health`)).ok) return } catch { /* not up yet */ }
          await sleep(200)
        }
        throw new Error('The speech engine did not start within 30 seconds.')
      })()
      await Promise.race([healthy, died])
    })()
    this.ready.catch(() => { this.stop() })
    return this.ready
  }

  async transcribe(pcm: Int16Array, prompt: string): Promise<Segment[]> {
    await this.start()
    let audio = pcm
    if (audio.length < RATE * 1.1) { // whisper.cpp ignores input under 1 s; pad short replies like "Yes."
      audio = new Int16Array(Math.ceil(RATE * 1.1))
      audio.set(pcm)
    }
    const sec = audio.length / RATE
    const form = new FormData()
    const wav = new Uint8Array(Buffer.concat([wavHeader(audio.length * 2), Buffer.from(audio.buffer, audio.byteOffset, audio.byteLength)]))
    form.set('file', new Blob([wav], { type: 'audio/wav' }), 'clip.wav')
    form.set('response_format', 'verbose_json')
    form.set('temperature', '0')
    form.set('suppress_nst', 'true')
    // Whisper pads every clip to 30 s; sizing the window to the clip halves the work with the same words
    // (measured). 50 steps per second; too small a window makes whisper repeat itself, hence the margin.
    form.set('audio_ctx', String(Math.min(1500, Math.ceil(sec * 50) + 128)))
    if (prompt) form.set('prompt', prompt)
    const res = await fetch(`http://127.0.0.1:${this.port}/inference`, { method: 'POST', body: form, signal: AbortSignal.timeout(180_000) })
    if (!res.ok) throw new Error(`The speech engine returned an error (${res.status}).`)
    const json = (await res.json()) as { segments?: { start: number; end: number; text: string; no_speech_prob?: number; avg_logprob?: number }[] }
    return (json.segments ?? []).map((s) => ({
      start: s.start, end: s.end, text: String(s.text).trim(), noSpeech: s.no_speech_prob ?? 0, logprob: s.avg_logprob ?? 0
    }))
  }

  stop() {
    this.proc?.kill()
    this.proc = null
    this.ready = null
  }
}
