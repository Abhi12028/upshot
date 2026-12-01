import { spawn, type ChildProcess } from 'node:child_process'
import { closeSync, openSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { Chunker, type Clip } from './chunker'
import { RATE, wavHeader } from './wav'
import type { Levels, Track as TrackName } from '../shared/types'

const FORMAT = ['--rate', String(RATE), '--channels', '1', '--format', 's16']
// Mic = default source. System audio = the default sink's monitor, i.e. everything the speakers play.
const SOURCES = {
  you: [],
  them: ['--target', '@DEFAULT_AUDIO_SINK@', '-P', '{ stream.capture.sink=true }']
} as const

/** RMS of a raw s16 chunk mapped onto a -60..0 dBFS scale, 0..1. */
function loudness(b: Buffer): number {
  const n = b.length >> 1
  if (!n) return 0
  let sum = 0
  for (let i = 0; i < n; i++) {
    const s = b.readInt16LE(i * 2) / 32768
    sum += s * s
  }
  const db = 10 * Math.log10(sum / n + 1e-12)
  return Math.min(1, Math.max(0, (db + 60) / 60))
}

class Track {
  readonly proc: ChildProcess
  readonly started: Promise<void>
  private readonly exited: Promise<void>
  private fd: number
  private bytes = 0
  private stopping = false
  private live = false
  peak = 0

  private chunker: Chunker

  constructor(path: string, args: readonly string[], onDied: () => void, onClip: (c: Clip) => void) {
    this.chunker = new Chunker(onClip)
    this.fd = openSync(path, 'w')
    writeSync(this.fd, wavHeader(0))
    this.proc = spawn('pw-record', [...FORMAT, ...args, '-'], { stdio: ['ignore', 'pipe', 'pipe'] })

    let stderr = ''
    this.proc.stderr!.on('data', (d) => (stderr += d))
    this.exited = new Promise((r) => { this.proc.once('close', () => r()); this.proc.once('error', () => r()) })
    this.started = new Promise((resolve, reject) => {
      this.proc.stdout!.once('data', () => { this.live = true; resolve() })
      this.proc.once('error', (e: NodeJS.ErrnoException) =>
        reject(new Error(e.code === 'ENOENT'
          ? 'PipeWire tools are missing. Install the pipewire-bin package (Debian/Ubuntu) or pipewire-utils (Fedora), then try again.'
          : e.message)))
      this.proc.once('close', (code) => reject(new Error(stderr.trim() || `pw-record exited with code ${code}`)))
    })
    this.proc.stdout!.on('data', (b: Buffer) => {
      writeSync(this.fd, b)
      this.bytes += b.length
      this.peak = Math.max(this.peak, loudness(b))
      this.chunker.feed(b)
    })
    this.started.catch(() => {}) // the caller awaits it; this just keeps Node from flagging it as unhandled
    this.proc.once('close', () => { if (this.live && !this.stopping) onDied() })
  }

  /** Stops capture and finalises the WAV header. Safe to call twice. */
  async stop(): Promise<void> {
    if (this.stopping) return this.exited
    this.stopping = true
    this.proc.kill('SIGINT')
    await this.exited
    writeSync(this.fd, wavHeader(this.bytes & ~1), 0, 44, 0)
    closeSync(this.fd)
    this.chunker.flush() // the last words before Stop
  }
}

export class Recorder {
  private tracks: { you: Track; them: Track } | null = null
  private timer?: NodeJS.Timeout

  constructor(
    readonly id: string,
    private readonly dir: string,
    private readonly onLevels: (l: Levels) => void,
    private readonly onProblem: (message: string) => void,
    private readonly onClip: (track: TrackName, clip: Clip) => void
  ) {}

  async start(): Promise<void> {
    const died = (what: string) => () => this.onProblem(`${what} capture stopped unexpectedly. The rest of the meeting is still being recorded.`)
    const t = {
      you: new Track(join(this.dir, 'you.wav'), SOURCES.you, died('Microphone'), (c) => this.onClip('you', c)),
      them: new Track(join(this.dir, 'them.wav'), SOURCES.them, died('System audio'), (c) => this.onClip('them', c))
    }
    this.tracks = t
    const timeout = new Promise<never>((_, rej) =>
      setTimeout(() => rej(new Error('PipeWire did not deliver any audio within 4 seconds. Check that PipeWire is running.')), 4000))
    try {
      await Promise.race([Promise.all([t.you.started, t.them.started]), timeout])
    } catch (e) {
      await Promise.all([t.you.stop(), t.them.stop()])
      this.tracks = null
      throw e
    }
    // 20 fps meters with a gentle fall-off, so bars glide instead of flicker
    this.timer = setInterval(() => {
      this.onLevels({ you: t.you.peak, them: t.them.peak })
      t.you.peak *= 0.6
      t.them.peak *= 0.6
    }, 50)
  }

  async stop(): Promise<void> {
    clearInterval(this.timer)
    if (this.tracks) await Promise.all([this.tracks.you.stop(), this.tracks.them.stop()])
    this.tracks = null
  }
}
