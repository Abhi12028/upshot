// Minimal typings for the parts of sherpa-onnx-node we use (the package ships none).
declare module 'sherpa-onnx-node' {
  export class OfflineRecognizer {
    constructor(config: object)
    createStream(): { acceptWaveform(w: { samples: Float32Array; sampleRate: number }): void }
    decodeAsync(stream: object): Promise<void>
    getResult(stream: object): { text: string; tokens?: string[]; timestamps?: number[] }
  }
}
