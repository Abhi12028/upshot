import { closeSync, openSync, readFileSync, readSync, statSync, writeFileSync, writeSync } from 'node:fs'

export const RATE = 16000 // 16 kHz mono s16: what whisper.cpp wants, no resampling later
const HEADER = 44

export function wavHeader(dataBytes: number, rate = RATE): Buffer {
  const h = Buffer.alloc(HEADER)
  h.write('RIFF', 0)
  h.writeUInt32LE(36 + dataBytes, 4)
  h.write('WAVE', 8)
  h.write('fmt ', 12)
  h.writeUInt32LE(16, 16) // fmt chunk size
  h.writeUInt16LE(1, 20) // PCM
  h.writeUInt16LE(1, 22) // mono
  h.writeUInt32LE(rate, 24)
  h.writeUInt32LE(rate * 2, 28) // byte rate
  h.writeUInt16LE(2, 32) // block align
  h.writeUInt16LE(16, 34) // bits per sample
  h.write('data', 36)
  h.writeUInt32LE(dataBytes, 40)
  return h
}

/** Rewrites the header from the file size, so a recording cut off by a crash still plays. */
export function repairHeader(path: string): number {
  const data = Math.max(0, statSync(path).size - HEADER) & ~1
  const fd = openSync(path, 'r+')
  writeSync(fd, wavHeader(data), 0, HEADER, 0)
  closeSync(fd)
  return data
}

function samples(path: string): Int16Array {
  const b = readFileSync(path)
  const len = (b.length - HEADER) & ~1
  return len > 0 ? new Int16Array(b.buffer.slice(b.byteOffset + HEADER, b.byteOffset + HEADER + len)) : new Int16Array(0)
}

/** Sums two mono tracks into one playable file. Returns duration in ms. */
// ponytail: loads both tracks into memory (~115 MB/hour each); stream in chunks if multi-hour calls matter
export function mixWavs(a: string, b: string, out: string): number {
  const A = samples(a)
  const B = samples(b)
  const n = Math.max(A.length, B.length)
  const mixed = new Int16Array(n)
  for (let i = 0; i < n; i++) {
    const s = (A[i] ?? 0) + (B[i] ?? 0)
    mixed[i] = s > 32767 ? 32767 : s < -32768 ? -32768 : s
  }
  writeFileSync(out, Buffer.concat([wavHeader(n * 2), Buffer.from(mixed.buffer)]))
  return Math.round((n * 1000) / RATE)
}

/** Reads `count` samples starting at `start` from a mono s16 WAV, for re-transcribing a clip. */
export function readSamples(path: string, start: number, count: number): Int16Array {
  const buf = Buffer.alloc(count * 2)
  const fd = openSync(path, 'r')
  const got = readSync(fd, buf, 0, buf.length, HEADER + start * 2)
  closeSync(fd)
  return new Int16Array(buf.buffer, buf.byteOffset, got >> 1)
}
