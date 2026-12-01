import assert from 'node:assert/strict'
import { Chunker, type Clip } from './chunker.ts'

const RATE = 16000
// quiet room noise with "speech" (a loud 220 Hz tone) at the given [startSec, endSec] spans
function signal(totalSec: number, speech: [number, number][]) {
  const n = totalSec * RATE, out = Buffer.alloc(n * 2)
  for (let i = 0; i < n; i++) {
    const t = i / RATE
    const loud = speech.some(([a, b]) => t >= a && t < b)
    const s = (Math.random() - 0.5) * 60 + (loud ? Math.sin(2 * Math.PI * 220 * t) * 8000 : 0)
    out.writeInt16LE(Math.round(s), i * 2)
  }
  return out
}
function run(buf: Buffer, feedBytes = 3200) {
  const clips: Clip[] = []
  const c = new Chunker((x) => clips.push(x))
  for (let o = 0; o < buf.length; o += feedBytes) c.feed(buf.subarray(o, o + feedBytes))
  c.flush()
  return clips.map((x) => [x.startSample / RATE, (x.startSample + x.pcm.length) / RATE])
}

// two utterances separated by a 1.5 s pause -> two clips with pre-roll and a short tail
const two = run(signal(8, [[1, 3], [4.5, 6]]))
assert.equal(two.length, 2, JSON.stringify(two))
assert.ok(two[0][0] >= 0.6 && two[0][0] <= 1.0 && two[0][1] > 3 && two[0][1] < 3.4, `clip 1 ${two[0]}`)
assert.ok(two[1][0] >= 4.1 && two[1][0] <= 4.5 && two[1][1] > 6 && two[1][1] < 6.4, `clip 2 ${two[1]}`)

// a 400 ms pause doesn't split a sentence
assert.equal(run(signal(6, [[1, 2.5], [2.9, 4]])).length, 1)

// a 100 ms click is dropped; pure silence yields nothing
assert.equal(run(signal(4, [[1, 1.1]])).length, 0)
assert.equal(run(signal(5, [])).length, 0)

// a 45 s monologue is force-cut into <= 20 s clips without losing audio
const long = run(signal(47, [[1, 46]]))
assert.ok(long.length === 3 && long.every(([a, b]) => b - a <= 20.01), JSON.stringify(long))
assert.ok(Math.abs(long[1][0] - long[0][1]) < 0.001, 'cuts are contiguous')

// speech still running when recording stops is flushed; odd-sized feeds don't matter
assert.equal(run(signal(3, [[1, 3]]), 1001).length, 1)

console.log('chunker: all checks passed')
