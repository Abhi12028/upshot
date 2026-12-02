/**
 * Speech recognition in an Electron utility process: model loads (up to ~15 s) and decoding never
 * touch the main process, so the window stays responsive. One process per model.
 * argv: <model name> <model folder>
 */
import { OfflineRecognizer } from 'sherpa-onnx-node'
import { join } from 'node:path'

type Seg = { start: number; end: number; text: string }
const [name, dir] = process.argv.slice(-2)
const post = (m: unknown) => process.parentPort.postMessage(m)

function config() {
  const f = (x: string) => join(dir, x)
  const common = { tokens: f('tokens.txt'), numThreads: 4, provider: 'cpu', debug: 0 }
  if (name === 'parakeet')
    return { featConfig: { sampleRate: 16000, featureDim: 80 }, modelConfig: { ...common, modelType: 'nemo_transducer',
      transducer: { encoder: f('encoder.int8.onnx'), decoder: f('decoder.int8.onnx'), joiner: f('joiner.int8.onnx') } } }
  return { featConfig: { sampleRate: 16000, featureDim: 128 }, modelConfig: { ...common,
    cohereTranscribe: { encoder: f('encoder.int8.onnx'), decoder: f('decoder.int8.onnx'), language: 'en', usePunct: 1, useItn: 1 } } }
}

/** One line per sentence when the model gives token timings (Parakeet); otherwise the clip is one line. */
function sentences(r: { text: string; tokens?: string[]; timestamps?: number[] }, duration: number): Seg[] {
  const { tokens, timestamps: ts } = r
  if (!tokens?.length || tokens.length !== ts?.length) return r.text.trim() ? [{ start: 0, end: duration, text: r.text.trim() }] : []
  const out: Seg[] = []
  let text = '', start = ts[0]
  tokens.forEach((tok, i) => {
    text += tok
    const last = i === tokens.length - 1
    if (last || /[.?!]$/.test(tok.trim())) {
      if (text.trim()) out.push({ start, end: last ? duration : ts[i + 1], text: text.trim() })
      text = ''
      if (!last) start = ts[i + 1]
    }
  })
  return out
}

let rec: OfflineRecognizer
try {
  rec = new OfflineRecognizer(config())
  post({ type: 'ready' })
} catch (e) {
  post({ type: 'failed', message: String((e as Error).message ?? e) })
  process.exit(1)
}

// one clip at a time, in arrival order (the main process already queues by priority)
let chain = Promise.resolve()
process.parentPort.on('message', ({ data }: { data: { id: number; pcm: Float32Array } }) => {
  chain = chain.then(async () => {
    try {
      const s = rec.createStream()
      s.acceptWaveform({ samples: data.pcm, sampleRate: 16000 })
      await rec.decodeAsync(s)
      post({ type: 'result', id: data.id, segments: sentences(rec.getResult(s), data.pcm.length / 16000) })
    } catch (e) {
      post({ type: 'result', id: data.id, error: String((e as Error).message ?? e) })
    }
  })
})
