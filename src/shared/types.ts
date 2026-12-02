export type Meeting = {
  id: string
  title: string
  notes: string
  startedAt: number
  endedAt?: number
  durationMs?: number
  status: 'recording' | 'done'
  attendees?: string[] // from the calendar event this meeting was recorded during
}

/** 0..1 loudness per track: "you" = microphone, "them" = whatever the speakers play */
export type Levels = { you: number; them: number }

export type Track = 'you' | 'them'
export type ModelName = 'parakeet' | 'cohere'
/** A stretch of speech cut at natural pauses; whisper sees one clip at a time. */
export type TxClip = { id: number; track: Track; startMs: number; endMs: number }
export type Line = { clipId: number; track: Track; startMs: number; endMs: number; text: string }
export type Transcript = { model: ModelName; clips: TxClip[]; lines: Line[]; refined: boolean }
export type TxStatus = {
  phase: 'idle' | 'live' | 'finishing' | 'refining' | 'transcribing'
  pending: number // clips waiting for the engine
  done: number // progress of a refine/transcribe pass
  total: number
  etaSec?: number // estimated time left in an accuracy/transcribe pass
  message?: string // engine problem, shown in the panel
}
export type TxState = { transcript: Transcript | null; status: TxStatus }

export type Template = 'general' | 'one_on_one' | 'sales' | 'standup'
export type AiPoint = { text: string; source: 'notes' | 'transcript' }
export type AiNotes = {
  title: string
  overview: string
  sections: { heading: string; points: AiPoint[] }[]
  actionItems: { owner: string; task: string; due: string; done: boolean }[]
  template: Template
  model: string
  generatedAt: number
}
export type AiState = { phase: 'idle' | 'working'; notes: AiNotes | null; message?: string }
export type Settings = { hasKey: boolean; keySource: 'saved' | 'environment' | null; keyring: string }

export type CalEvent = { id: string; title: string; start: number; end: number; attendees: string[]; platform?: string }
export type CalState = { connected: boolean; events: CalEvent[]; fetchedAt?: number; error?: string }
export type SearchHit = {
  meetingId: string; title: string; startedAt: number
  source: 'title' | 'notes' | 'ai' | 'transcript'
  snippet: string
  atMs?: number // transcript hits: where in the recording
}
export type DetectEvent = { kind: 'started'; app: string; event?: string } | { kind: 'ended'; app: string } | { kind: 'clear' }
