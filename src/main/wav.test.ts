import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mixWavs, repairHeader, wavHeader, RATE } from './wav.ts'

const d = mkdtempSync(join(tmpdir(), 'nt-wav-'))
const pcm = (...s: number[]) => Buffer.from(new Int16Array(s).buffer)

// header fields
const h = wavHeader(100)
assert.equal(h.toString('ascii', 0, 4), 'RIFF')
assert.equal(h.readUInt32LE(4), 136)
assert.equal(h.readUInt32LE(24), RATE)
assert.equal(h.readUInt32LE(40), 100)

// crash recovery: header says 0 bytes, file holds 3 samples + a stray byte
const crashed = join(d, 'crashed.wav')
writeFileSync(crashed, Buffer.concat([wavHeader(0), pcm(1, 2, 3), Buffer.from([7])]))
assert.equal(repairHeader(crashed), 6)
assert.equal(readFileSync(crashed).readUInt32LE(40), 6)

// mix: sums, clamps both ways, pads the shorter track with silence
const a = join(d, 'a.wav'), b = join(d, 'b.wav'), out = join(d, 'out.wav')
writeFileSync(a, Buffer.concat([wavHeader(8), pcm(100, 30000, -30000, 5)]))
writeFileSync(b, Buffer.concat([wavHeader(6), pcm(-50, 30000, -30000)]))
const ms = mixWavs(a, b, out)
const o = readFileSync(out)
assert.equal(o.readUInt32LE(40), 8)
assert.deepEqual([...new Int16Array(o.buffer.slice(o.byteOffset + 44, o.byteOffset + 52))], [50, 32767, -32768, 5])
assert.equal(ms, 0) // 4 samples at 16 kHz rounds to 0 ms

console.log('wav: all checks passed')
