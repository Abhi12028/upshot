export type Meeting = {
  id: string
  title: string
  notes: string
  startedAt: number
  endedAt?: number
  durationMs?: number
  status: 'recording' | 'done'
}

/** 0..1 loudness per track: "you" = microphone, "them" = whatever the speakers play */
export type Levels = { you: number; them: number }
