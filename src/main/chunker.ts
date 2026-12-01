/**
 * Splits a live 16 kHz s16 mono stream into speech clips at natural pauses.
 * Energy-based with an adaptive noise floor: cheap enough to run on every chunk from pw-record,
 * and silence never reaches whisper (which invents "Thank you." on silent input).
 */
// ponytail: energy VAD; swap in Silero (whisper.cpp ships it) if noisy rooms produce junk clips

export type Clip = { startSample: number; pcm: Int16Array }

const FRAME = 480 // 30 ms
const PRE_ROLL = 10 // frames kept before speech starts (300 ms), so first syllables aren't clipped
const END_SILENCE = 20 // 600 ms pause ends a clip
const TAIL = 7 // keep 210 ms of trailing silence
const MIN_SPEECH = 8 // under 240 ms of speech in a clip = a click or a cough, dropped
const MAX_FRAMES = Math.round(20_000 / 30) // force a cut at 20 s

export class Chunker {
  private carry: number[] = [] // partial frame between feeds
  private frames: Int16Array[] = [] // current clip, or the pre-roll ring while idle
  private clipStart = -1 // frame index of clip start, -1 = idle
  private frameIndex = 0
  private silence = 0
  private speech = 0
  private floor = -60 // dBFS, tracks the room's background level

  private readonly onClip: (c: Clip) => void
  constructor(onClip: (c: Clip) => void) { this.onClip = onClip }

  feed(chunk: Buffer) {
    const n = chunk.length >> 1
    for (let i = 0; i < n; i++) {
      this.carry.push(chunk.readInt16LE(i * 2))
      if (this.carry.length === FRAME) {
        this.frame(Int16Array.from(this.carry))
        this.carry = []
      }
    }
  }

  /** Ends any clip in progress, e.g. when recording stops. */
  flush() {
    if (this.clipStart >= 0) this.emit(this.frames.length)
  }

  private frame(f: Int16Array) {
    let sum = 0
    for (let i = 0; i < f.length; i++) sum += f[i] * f[i]
    const db = 10 * Math.log10(sum / f.length / 32768 ** 2 + 1e-12)
    // floor drops instantly to quieter frames and creeps up slowly (~0.6 dB/s), so speech doesn't raise it
    this.floor = db < this.floor ? db : Math.min(this.floor + 0.02, -30)
    const isSpeech = db > Math.max(this.floor + 12, -50)

    this.frames.push(f)
    if (this.clipStart < 0) {
      if (isSpeech) {
        this.clipStart = this.frameIndex - (this.frames.length - 1)
        this.speech = 1
        this.silence = 0
      } else if (this.frames.length > PRE_ROLL) {
        this.frames.shift()
      }
    } else {
      if (isSpeech) { this.speech++; this.silence = 0 } else this.silence++
      if (this.silence >= END_SILENCE) this.emit(this.frames.length - this.silence + TAIL)
      else if (this.frames.length >= MAX_FRAMES) this.emit(this.frames.length)
    }
    this.frameIndex++
  }

  private emit(keep: number) {
    if (this.speech >= MIN_SPEECH) {
      const kept = this.frames.slice(0, keep)
      const pcm = new Int16Array(kept.length * FRAME)
      kept.forEach((f, i) => pcm.set(f, i * FRAME))
      this.onClip({ startSample: this.clipStart * FRAME, pcm })
    }
    this.frames = []
    this.clipStart = -1
    this.speech = 0
    this.silence = 0
  }
}
