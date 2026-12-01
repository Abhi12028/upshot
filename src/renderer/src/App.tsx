import { useCallback, useEffect, useRef, useState } from 'react'
import type { AiNotes, AiState, Levels, Line, Meeting, Settings, Template, TxState, TxStatus } from '../../shared/types'

const api = window.api

/* ---------- formatting ---------- */

const pad = (n: number) => String(n).padStart(2, '0')
function clock(sec: number) {
  const s = Math.max(0, Math.floor(sec))
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60)
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`
}
const time = (ts: number) => new Date(ts).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
function dayLabel(ts: number) {
  const d = new Date(ts), today = new Date()
  const days = Math.round((new Date(today.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 864e5)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
}
const longDate = (ts: number) =>
  new Date(ts).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })
const errorText = (e: unknown) =>
  String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
const titleOf = (m: Meeting) => m.title.trim() || 'Untitled meeting'

/* ---------- icons ---------- */

const Icon = {
  plus: <path d="M12 5v14M5 12h14" />,
  play: <path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none" />,
  pause: <path d="M8 5h3v14H8zM13 5h3v14h-3z" fill="currentColor" stroke="none" />,
  mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>,
  gear: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></>,
  sparkle: <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />
}
const Svg = ({ i, className = 'size-4' }: { i: keyof typeof Icon; className?: string }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {Icon[i]}
  </svg>
)
const Kbd = ({ children }: { children: string }) => (
  <kbd className="rounded border border-current/20 px-1 font-sans text-[10px] font-medium opacity-60">{children}</kbd>
)

/* ---------- app ---------- */

export default function App() {
  const [meetings, setMeetings] = useState<Meeting[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [recordingId, setRecordingId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [txs, setTxs] = useState<Record<string, TxState>>({})
  const [showTx, setShowTx] = useState(() => { try { return localStorage.getItem('nt.tx') !== '0' } catch { return true } })
  const audio = useRef<HTMLAudioElement | null>(null)
  const [playMs, setPlayMs] = useState<number | null>(null)
  const [ais, setAis] = useState<Record<string, AiState>>({})
  const [settingsOpen, setSettingsOpen] = useState(false)

  const refresh = useCallback(async () => {
    const list = await api.list()
    setMeetings(list)
    return list
  }, [])

  useEffect(() => {
    refresh().then((list) => setSelectedId((id) => id ?? list[0]?.id ?? null))
    const offs = [
      api.onProblem(setProblem),
      api.onTranscript((id, st) => setTxs((t) => ({ ...t, [id]: st }))),
      api.onAi((id, st) => { setAis((a) => ({ ...a, [id]: st })); refresh() }) // refresh picks up an AI-written title
    ]
    return () => offs.forEach((off) => off())
  }, [refresh])

  // load a meeting's saved transcript the first time it's opened
  useEffect(() => {
    if (selectedId && !txs[selectedId]) api.getTranscript(selectedId).then((st) => setTxs((t) => (t[selectedId] ? t : { ...t, [selectedId]: st })))
    if (selectedId && !ais[selectedId]) api.getAi(selectedId).then((st) => setAis((a) => (a[selectedId] ? a : { ...a, [selectedId]: st })))
    setPlayMs(null)
  }, [selectedId, txs, ais])

  const toggleTx = useCallback(() => setShowTx((v) => {
    try { localStorage.setItem('nt.tx', v ? '0' : '1') } catch { /* per-device preference only */ }
    return !v
  }), [])

  const toggle = useCallback(async () => {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      if (recordingId) {
        await api.stop()
        setRecordingId(null)
      } else {
        const m = await api.start()
        setRecordingId(m.id)
        setSelectedId(m.id)
      }
      await refresh()
    } catch (e) {
      setProblem(errorText(e))
    } finally {
      setBusy(false)
    }
  }, [busy, recordingId, refresh])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); toggle() }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 't') { e.preventDefault(); toggleTx() }
      if ((e.ctrlKey || e.metaKey) && e.key === ',') { e.preventDefault(); setSettingsOpen(true) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [toggle, toggleTx])

  const save = useCallback((id: string, patch: { title?: string; notes?: string }) => {
    setMeetings((ms) => ms.map((m) => (m.id === id ? { ...m, ...patch } : m)))
    api.update(id, patch).catch((e) => setProblem(`Couldn't save: ${errorText(e)}`))
  }, [])

  const selected = meetings.find((m) => m.id === selectedId) ?? null
  const recording = meetings.find((m) => m.id === recordingId) ?? null

  return (
    <div className="flex h-full bg-canvas text-ink">
      <Sidebar meetings={meetings} selectedId={selectedId} recordingId={recordingId} busy={busy}
        onSelect={setSelectedId} onNew={toggle} onSettings={() => setSettingsOpen(true)} />
      {settingsOpen && <SettingsDialog onClose={() => setSettingsOpen(false)} />}

      <main className="relative flex min-w-0 flex-1 flex-col">
        {problem && (
          <div role="alert" className="mx-6 mt-4 flex items-start gap-3 rounded-lg bg-rec-soft px-4 py-3 text-sm text-ink">
            <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-rec" />
            <p className="flex-1" data-selectable>{problem}</p>
            <button onClick={() => setProblem(null)} className="text-sub hover:text-ink">Dismiss</button>
          </div>
        )}

        <div className="flex min-h-0 flex-1">
          <div className="relative flex min-w-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 overflow-y-auto">
              {selected
                ? <MeetingView key={selected.id} meeting={selected} live={selected.id === recordingId} onSave={save}
                    audio={audio} onTime={setPlayMs} ai={ais[selected.id]} onSettings={() => setSettingsOpen(true)} />
                : <Empty hasMeetings={meetings.length > 0} busy={busy} onStart={toggle} />}
            </div>
            {recording && <RecorderBar meeting={recording} busy={busy} onStop={toggle} tx={txs[recording.id]?.status}
              onJump={() => setSelectedId(recording.id)} showJump={selectedId !== recording.id} />}
          </div>
          {selected && showTx && (
            <TranscriptPane key={selected.id} state={txs[selected.id]} live={selected.id === recordingId}
              playable={selected.status === 'done'} playMs={playMs} onClose={toggleTx}
              onTranscribe={() => api.transcribe(selected.id)}
              onSeek={(ms) => { const a = audio.current; if (a) { a.currentTime = ms / 1000; a.play() } }} />
          )}
        </div>
      </main>
    </div>
  )
}

/* ---------- sidebar ---------- */

function Sidebar(p: {
  meetings: Meeting[]; selectedId: string | null; recordingId: string | null; busy: boolean
  onSelect: (id: string) => void; onNew: () => void; onSettings: () => void
}) {
  const groups: [string, Meeting[]][] = []
  for (const m of p.meetings) {
    const label = dayLabel(m.startedAt)
    const last = groups.at(-1)
    if (last?.[0] === label) last[1].push(m)
    else groups.push([label, [m]])
  }

  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-line bg-panel">
      <div className="flex items-center gap-2 px-5 pt-5 pb-4">
        <span className="grid size-6 place-items-center rounded-md bg-ink text-canvas"><Svg i="mic" className="size-3.5" /></span>
        <span className="text-[15px] font-semibold tracking-tight">NotesTaker</span>
      </div>

      <div className="px-3 pb-3">
        <button onClick={p.onNew} disabled={p.busy || !!p.recordingId}
          className="flex w-full items-center gap-2 rounded-lg bg-ink px-3 py-2 text-sm font-medium text-canvas transition hover:opacity-90 active:scale-[.98] disabled:opacity-40">
          <Svg i="plus" />
          <span className="flex-1 text-left">New meeting</span>
          <Kbd>Ctrl ↵</Kbd>
        </button>
      </div>

      <nav className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        {groups.map(([label, items]) => (
          <section key={label} className="mt-3">
            <h3 className="px-2 pb-1 text-[11px] font-medium tracking-wide text-faint uppercase">{label}</h3>
            {items.map((m) => {
              const active = m.id === p.selectedId
              return (
                <button key={m.id} onClick={() => p.onSelect(m.id)}
                  className={`flex w-full flex-col rounded-lg px-2 py-2 text-left transition ${active ? 'bg-card shadow-[0_1px_2px_rgb(0_0_0/.06)]' : 'hover:bg-card/60'}`}>
                  <span className={`truncate text-sm ${m.title.trim() ? 'font-medium' : 'text-sub'}`}>{titleOf(m)}</span>
                  <span className="mt-0.5 flex items-center gap-1.5 text-xs text-faint tabular-nums">
                    {m.id === p.recordingId
                      ? <><span className="breathe size-1.5 rounded-full bg-rec" /><span className="text-rec">Recording</span></>
                      : <>{time(m.startedAt)}{m.durationMs != null && <> · {clock(m.durationMs / 1000)}</>}</>}
                  </span>
                </button>
              )
            })}
          </section>
        ))}
      </nav>
      <button onClick={p.onSettings} className="mx-3 mb-3 flex items-center gap-2 rounded-lg px-2 py-2 text-sm text-sub transition hover:bg-card/60 hover:text-ink">
        <Svg i="gear" /><span className="flex-1 text-left">Settings</span><Kbd>Ctrl ,</Kbd>
      </button>
    </aside>
  )
}

/* ---------- empty state ---------- */

function Empty({ hasMeetings, busy, onStart }: { hasMeetings: boolean; busy: boolean; onStart: () => void }) {
  return (
    <div className="grid h-full place-items-center px-8">
      <div className="flex max-w-sm flex-col items-center gap-4 text-center">
        <button onClick={onStart} disabled={busy} aria-label="Start recording"
          className="grid size-16 place-items-center rounded-full bg-ink text-canvas shadow-lg transition hover:scale-105 active:scale-95 disabled:opacity-40">
          <Svg i="mic" className="size-6" />
        </button>
        <h1 className="text-xl font-semibold tracking-tight text-balance">
          {hasMeetings ? 'Pick a meeting, or start a new one' : 'Start your first meeting'}
        </h1>
        <p className="text-sm leading-relaxed text-sub text-balance">
          NotesTaker records your microphone and everything your speakers play, so it works with any
          call app. No bot joins the call, and the audio stays on this computer.
        </p>
        <p className="text-xs text-faint">Press <Kbd>Ctrl ↵</Kbd> any time to start or stop.</p>
      </div>
    </div>
  )
}

/* ---------- meeting ---------- */

function MeetingView({ meeting, live, onSave, audio, onTime, ai, onSettings }: {
  meeting: Meeting; live: boolean; onSave: (id: string, p: { title?: string; notes?: string }) => void
  audio: React.RefObject<HTMLAudioElement | null>; onTime: (ms: number) => void
  ai?: AiState; onSettings: () => void
}) {
  const [title, setTitle] = useState(meeting.title)
  const titleInput = useRef<HTMLInputElement>(null)
  // pick up a title Claude wrote, unless the user is typing in the field
  useEffect(() => { if (document.activeElement !== titleInput.current) setTitle(meeting.title) }, [meeting.title])
  const [tab, setTab] = useState<'ai' | 'mine' | null>(null)
  const view = live ? 'mine' : tab ?? (meeting.status === 'done' ? 'ai' : 'mine') // AI notes are the outcome of a finished meeting
  const [notes, setNotes] = useState(meeting.notes)
  const latest = useRef({ notes, saved: meeting.notes })
  latest.current.notes = notes

  // autosave notes 400 ms after typing stops; flush anything pending when leaving the meeting
  useEffect(() => {
    if (notes === latest.current.saved) return
    const t = setTimeout(() => { latest.current.saved = notes; onSave(meeting.id, { notes }) }, 400)
    return () => clearTimeout(t)
  }, [notes, meeting.id, onSave])
  useEffect(() => () => {
    const { notes, saved } = latest.current
    if (notes !== saved) onSave(meeting.id, { notes })
  }, [meeting.id, onSave])

  const saveTitle = () => { if (title !== meeting.title) onSave(meeting.id, { title }) }

  return (
    <article className="mx-auto flex max-w-3xl flex-col gap-6 px-10 pt-14 pb-40">
      <header className="flex flex-col gap-2">
        <p className="text-[13px] text-faint tabular-nums">
          {longDate(meeting.startedAt)} · {time(meeting.startedAt)}
          {meeting.durationMs != null && <> · {clock(meeting.durationMs / 1000)}</>}
        </p>
        <input ref={titleInput} value={title} onChange={(e) => setTitle(e.target.value)} onBlur={saveTitle}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          placeholder="Untitled meeting" aria-label="Meeting title" maxLength={200}
          className="w-full bg-transparent text-[30px] leading-tight font-semibold tracking-tight outline-none placeholder:text-faint" />
      </header>

      {meeting.status === 'done' && meeting.durationMs != null && <Player id={meeting.id} durationMs={meeting.durationMs} audio={audio} onTime={onTime} />}
      {live && (
        <p className="flex items-center gap-2 text-sm text-sub">
          <span className="breathe size-2 rounded-full bg-rec" />
          Listening to your microphone and system audio. Take notes below as you go.
        </p>
      )}

      {!live && meeting.status === 'done' && (
        <div role="tablist" className="flex gap-1 self-start rounded-lg bg-panel p-1 text-sm">
          {(['ai', 'mine'] as const).map((t) => (
            <button key={t} role="tab" aria-selected={view === t} onClick={() => setTab(t)}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition ${view === t ? 'bg-card shadow-[0_1px_2px_rgb(0_0_0/.08)]' : 'text-sub hover:text-ink'}`}>
              {t === 'ai' ? <><Svg i="sparkle" className="size-3.5" />AI notes</> : 'My notes'}
            </button>
          ))}
        </div>
      )}

      {view === 'ai'
        ? <AiNotesView id={meeting.id} ai={ai} onSettings={onSettings} />
        : <textarea value={notes} onChange={(e) => setNotes(e.target.value)} aria-label="Notes"
            placeholder={live ? 'Jot down anything worth remembering…' : 'Add notes…'} autoFocus={live}
            className="field-sizing-content min-h-48 w-full resize-none bg-transparent text-[15px] leading-7 outline-none placeholder:text-faint" />}
    </article>
  )
}

function Player({ id, durationMs, audio, onTime }: {
  id: string; durationMs: number; audio: React.RefObject<HTMLAudioElement | null>; onTime: (ms: number) => void
}) {
  const [t, setT] = useState(0)
  const [playing, setPlaying] = useState(false)
  const total = durationMs / 1000

  return (
    <div className="flex items-center gap-3 rounded-xl border border-line bg-card px-2.5 py-2">
      <button onClick={() => (audio.current!.paused ? audio.current!.play() : audio.current!.pause())}
        aria-label={playing ? 'Pause' : 'Play'}
        className="grid size-8 shrink-0 place-items-center rounded-full bg-ink text-canvas transition active:scale-90">
        <Svg i={playing ? 'pause' : 'play'} className="size-3.5" />
      </button>
      <input type="range" min={0} max={total || 1} step={0.05} value={t} aria-label="Seek"
        onChange={(e) => { audio.current!.currentTime = +e.target.value; setT(+e.target.value) }}
        className="h-1 min-w-0 flex-1 cursor-pointer accent-ink" />
      <span className="w-24 shrink-0 text-right text-xs text-sub tabular-nums">{clock(t)} / {clock(total)}</span>
      <audio ref={audio} src={`nt://audio/${id}`} preload="metadata"
        onTimeUpdate={(e) => { setT(e.currentTarget.currentTime); onTime(e.currentTarget.currentTime * 1000) }}
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} />
    </div>
  )
}

/* ---------- recorder bar ---------- */

function RecorderBar({ meeting, busy, onStop, onJump, showJump, tx }: {
  meeting: Meeting; busy: boolean; onStop: () => void; onJump: () => void; showJump: boolean; tx?: TxStatus
}) {
  const [levels, setLevels] = useState<Levels>({ you: 0, them: 0 })
  const [now, setNow] = useState(Date.now())
  useEffect(() => api.onLevels(setLevels), [])
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t) }, [])

  return (
    <div className="rise absolute inset-x-0 bottom-6 mx-auto flex w-fit items-center gap-4 rounded-full border border-line bg-card py-2 pr-2 pl-5 shadow-[0_8px_30px_rgb(0_0_0/.12)]">
      <button onClick={onJump} disabled={!showJump} className="flex items-center gap-2 text-sm font-medium tabular-nums">
        <span className="breathe size-2 rounded-full bg-rec" />
        {clock((now - meeting.startedAt) / 1000)}
      </button>
      <Meter label="You" level={levels.you} />
      <Meter label="Them" level={levels.them} />
      {tx && (
        <span className="border-l border-line pl-3 text-xs text-sub tabular-nums" title={tx.message}>
          {tx.message ? 'Transcript off' : tx.pending > 2 ? `Catching up · ${tx.pending}` : 'Live'}
        </span>
      )}
      <button onClick={onStop} disabled={busy}
        className="flex items-center gap-2 rounded-full bg-rec px-4 py-1.5 text-sm font-medium text-white transition hover:opacity-90 active:scale-95 disabled:opacity-50">
        <span className="size-2.5 rounded-[3px] bg-white" />
        {busy ? 'Saving…' : 'Stop'}
      </button>
    </div>
  )
}

const BARS = [0.15, 0.3, 0.45, 0.6, 0.75]
function Meter({ label, level }: { label: string; level: number }) {
  return (
    <div className="flex items-center gap-2" title={`${label}: ${Math.round(level * 100)}%`}>
      <span className="text-xs text-sub">{label}</span>
      <div className="flex h-4 items-end gap-[3px]" aria-hidden>
        {BARS.map((th, i) => (
          <span key={i} className="w-[3px] rounded-full bg-ink transition-[height,opacity] duration-75"
            style={{ height: `${30 + i * 17.5}%`, opacity: level > th ? 1 : 0.18 }} />
        ))}
      </div>
    </div>
  )
}

/* ---------- transcript ---------- */

type Block = { track: Line['track']; startMs: number; lines: Line[] }
function toBlocks(lines: Line[]): Block[] {
  const out: Block[] = []
  for (const l of lines) {
    const last = out.at(-1)
    // same speaker within 4 s reads as one turn, not a row per sentence
    if (last && last.track === l.track && l.startMs - last.lines.at(-1)!.endMs < 4000) last.lines.push(l)
    else out.push({ track: l.track, startMs: l.startMs, lines: [l] })
  }
  return out
}

function TranscriptPane({ state, live, playable, playMs, onSeek, onTranscribe, onClose }: {
  state?: TxState; live: boolean; playable: boolean; playMs: number | null
  onSeek: (ms: number) => void; onTranscribe: () => void; onClose: () => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const [follow, setFollow] = useState(true)
  const lines = state?.transcript?.lines ?? []
  const status = state?.status
  const blocks = toBlocks(lines)
  const playing = playMs == null ? null : lines.findLast((l) => l.startMs <= playMs + 150)

  useEffect(() => {
    if (live && follow) box.current?.scrollTo({ top: box.current.scrollHeight, behavior: 'smooth' })
  }, [lines.length, live, follow, status?.pending])

  const progress = status && status.total > 0 ? Math.round((status.done / status.total) * 100) : null
  const busyLabel = status?.phase === 'refining' ? 'Improving accuracy'
    : status?.phase === 'transcribing' ? 'Transcribing recording'
    : status?.phase === 'finishing' ? `Finishing transcript${status.pending ? ` · ${status.pending} left` : ''}` : null

  return (
    <aside className="relative flex w-80 shrink-0 flex-col border-l border-line bg-panel">
      <header className="flex items-center justify-between px-4 py-3">
        <h2 className="text-sm font-semibold">Transcript</h2>
        <button onClick={onClose} className="flex items-center gap-1.5 text-xs text-sub hover:text-ink" aria-label="Hide transcript">
          Hide <Kbd>Ctrl T</Kbd>
        </button>
      </header>

      {busyLabel && (
        <div className="mx-3 mb-2 flex flex-col gap-1.5 rounded-lg border border-line bg-card px-3 py-2 text-xs">
          <span className="flex justify-between tabular-nums"><span>{busyLabel}</span>{progress != null && <span className="text-sub">{progress}%</span>}</span>
          <span className="h-[3px] overflow-hidden rounded-full bg-line">
            <span className={`block h-full rounded-full bg-ink transition-[width] duration-500 ${progress == null ? 'breathe w-1/3' : ''}`}
              style={progress != null ? { width: `${progress}%` } : undefined} />
          </span>
        </div>
      )}
      {status?.message && (
        <p className="mx-3 mb-2 rounded-lg bg-rec-soft px-3 py-2 text-xs leading-relaxed" data-selectable>{status.message}</p>
      )}

      <div ref={box} data-selectable className="relative min-h-0 flex-1 overflow-y-auto px-3 pb-6"
        onScroll={(e) => { const el = e.currentTarget; setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 48) }}>
        {blocks.map((b) => (
          <section key={`${b.track}-${b.startMs}`} className="tx-in flex flex-col gap-0.5 rounded-lg px-2 py-2">
            <h3 className={`flex items-baseline gap-2 text-[11px] font-semibold ${b.track === 'you' ? 'text-ink' : 'text-sub'}`}>
              {b.track === 'you' ? 'You' : 'Them'}
              <span className="font-normal text-faint tabular-nums">{clock(b.startMs / 1000)}</span>
            </h3>
            <p className={`text-[13px] leading-relaxed ${b.track === 'them' ? 'text-sub' : ''}`}>
              {b.lines.map((l) => (
                <span key={`${l.clipId}-${l.startMs}`} onClick={playable ? () => onSeek(l.startMs) : undefined}
                  className={`rounded-sm transition-colors ${playable ? 'cursor-pointer hover:bg-card' : ''} ${playing === l ? 'bg-card text-ink shadow-[0_0_0_2px_var(--card)]' : ''}`}>
                  {l.text}{' '}
                </span>
              ))}
            </p>
          </section>
        ))}

        {live && (status?.pending ?? 0) > 0 && (
          <div className="flex items-center gap-2 px-2 py-2" aria-label="Transcribing">
            <span className="shimmer h-2 w-28 rounded-full" /><span className="shimmer h-2 w-12 rounded-full" />
          </div>
        )}

        {!lines.length && !busyLabel && (
          <div className="flex flex-col items-start gap-3 px-2 py-6 text-[13px] leading-relaxed text-sub">
            {live ? <p>Lines appear here a few seconds after someone speaks.</p>
              : playable && !status?.message ? (<>
                  <p>This meeting hasn't been transcribed yet.</p>
                  <button onClick={onTranscribe} className="rounded-lg bg-ink px-3 py-1.5 text-xs font-medium text-canvas transition hover:opacity-90 active:scale-95">
                    Transcribe recording
                  </button>
                </>)
              : status?.message ? null : <p>No speech was detected.</p>}
          </div>
        )}
      </div>

      {live && !follow && (
        <button onClick={() => { setFollow(true); box.current?.scrollTo({ top: box.current.scrollHeight, behavior: 'smooth' }) }}
          className="rise absolute inset-x-0 bottom-4 mx-auto w-fit rounded-full bg-ink px-3 py-1.5 text-xs font-medium text-canvas shadow-lg">
          ↓ Jump to live
        </button>
      )}
    </aside>
  )
}

/* ---------- AI notes ---------- */

const TEMPLATE_LABEL: Record<Template, string> = { general: 'General', one_on_one: 'One-to-one', sales: 'Sales call', standup: 'Stand-up' }

function toMarkdown(n: AiNotes) {
  const out = [`# ${n.title}`, '', n.overview, '']
  for (const s of n.sections) out.push(`## ${s.heading}`, ...s.points.map((p) => `- ${p.text}`), '')
  if (n.actionItems.length) out.push('## Action items', ...n.actionItems.map((a) => `- [${a.done ? 'x' : ' '}] ${a.owner ? `${a.owner}: ` : ''}${a.task}${a.due ? ` (${a.due})` : ''}`))
  return out.join('\n')
}

function AiNotesView({ id, ai, onSettings }: { id: string; ai?: AiState; onSettings: () => void }) {
  const n = ai?.notes
  const working = ai?.phase === 'working'
  const [template, setTemplate] = useState<Template>(n?.template ?? 'general')
  const [copied, setCopied] = useState(false)
  useEffect(() => { if (n) setTemplate(n.template) }, [n?.template])

  const copy = async () => {
    if (!n) return
    await navigator.clipboard.writeText(toMarkdown(n))
    setCopied(true)
    setTimeout(() => setCopied(false), 1600)
  }

  const toolbar = (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <label className="flex items-center gap-1.5 text-sub">
        Meeting type
        <select value={template} onChange={(e) => setTemplate(e.target.value as Template)} disabled={working}
          className="rounded-md border border-line bg-card px-2 py-1 text-ink outline-none">
          {Object.entries(TEMPLATE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </label>
      <button onClick={() => api.generateAi(id, template)} disabled={working}
        className="flex items-center gap-1.5 rounded-md bg-ink px-2.5 py-1 font-medium text-canvas transition hover:opacity-90 active:scale-95 disabled:opacity-40">
        <Svg i="sparkle" className="size-3.5" />{working ? 'Writing…' : n ? 'Regenerate' : 'Generate notes'}
      </button>
      {n && !working && (
        <button onClick={copy} className="rounded-md border border-line px-2.5 py-1 text-sub transition hover:text-ink">
          {copied ? 'Copied' : 'Copy as Markdown'}
        </button>
      )}
    </div>
  )

  const needsKey = ai?.message?.includes('Settings')
  return (
    <section className="flex flex-col gap-5">
      {toolbar}

      {ai?.message && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-lg bg-rec-soft px-4 py-3 text-sm">
          <p data-selectable>{ai.message}</p>
          {needsKey && <button onClick={onSettings} className="shrink-0 font-medium underline underline-offset-2">Open Settings</button>}
        </div>
      )}

      {working && !n && (
        <div className="flex flex-col gap-3" aria-label="Writing notes">
          <p className="text-sm text-sub">Claude is reading your notes and the transcript…</p>
          {[80, 64, 72, 40, 58].map((w, i) => <span key={i} className="shimmer h-3 rounded-full" style={{ width: `${w}%` }} />)}
        </div>
      )}

      {!n && !working && !ai?.message && (
        <p className="text-sm leading-relaxed text-sub">
          Claude combines what you wrote with the transcript into structured notes and action items. Your audio stays on this computer; only the text is sent.
        </p>
      )}

      {n && (
        <article data-selectable className={`flex flex-col gap-6 transition-opacity ${working ? 'opacity-40' : ''}`}>
          <p className="text-[15px] leading-7">{n.overview}</p>
          {n.sections.map((sec, i) => (
            <div key={i} className="flex flex-col gap-2">
              <h3 className="text-[15px] font-semibold tracking-tight">{sec.heading}</h3>
              <ul className="flex flex-col gap-1.5 pl-5 text-[15px] leading-7 marker:text-faint" style={{ listStyleType: 'disc' }}>
                {sec.points.map((pt, j) => (
                  <li key={j} className={pt.source === 'notes' ? 'text-ink' : 'text-sub'}>{pt.text}</li>
                ))}
              </ul>
            </div>
          ))}
          {n.actionItems.length > 0 && (
            <div className="flex flex-col gap-2">
              <h3 className="text-[15px] font-semibold tracking-tight">Action items</h3>
              <ul className="flex flex-col gap-1">
                {n.actionItems.map((a, i) => (
                  <li key={i}>
                    <label className="flex cursor-pointer items-start gap-3 rounded-lg px-2 py-1.5 transition hover:bg-panel">
                      <input type="checkbox" checked={a.done} onChange={(e) => api.setActionDone(id, i, e.target.checked)} className="sr-only" />
                      <span className={`mt-1 grid size-4 shrink-0 place-items-center rounded border transition ${a.done ? 'border-ink bg-ink text-canvas' : 'border-faint'}`}>
                        {a.done && <Svg i="check" className="size-3" />}
                      </span>
                      <span className={`text-[15px] leading-6 ${a.done ? 'text-faint line-through' : ''}`}>
                        {a.owner && <span className="font-medium">{a.owner}: </span>}{a.task}
                        {a.due && <span className="ml-2 rounded bg-panel px-1.5 py-0.5 text-xs text-sub">{a.due}</span>}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="flex items-center gap-3 text-xs text-faint">
            <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-ink" />From your notes</span>
            <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-sub" />Added from the transcript</span>
            <span className="ml-auto">{TEMPLATE_LABEL[n.template]} · {time(n.generatedAt)}</span>
          </p>
        </article>
      )}
    </section>
  )
}

/* ---------- settings ---------- */

function SettingsDialog({ onClose }: { onClose: () => void }) {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [key, setKey] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const load = useCallback(() => api.getSettings().then(setSettings), [])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])

  const submit = async (value: string | null) => {
    setSaving(true); setError(null)
    try { await api.setApiKey(value); setKey(''); await load() } catch (e) { setError(errorText(e)) } finally { setSaving(false) }
  }
  const weak = settings?.keyring === 'basic_text'

  return (
    <div className="fixed inset-0 z-20 grid place-items-center bg-black/30 p-6" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="settings-title" className="rise flex w-full max-w-md flex-col gap-5 rounded-2xl border border-line bg-card p-6 shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 id="settings-title" className="text-lg font-semibold tracking-tight">Settings</h2>
          <button onClick={onClose} className="text-sm text-sub hover:text-ink">Close</button>
        </div>

        <section className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h3 className="text-sm font-semibold">Claude API Key</h3>
            <p className="text-[13px] leading-relaxed text-sub">
              Used to write AI notes with Claude Opus 5.5 (about $0.08 for an hour-long meeting). Only your notes and the transcript text are sent; audio never leaves this computer.
            </p>
          </div>
          {settings?.hasKey ? (
            <div className="flex items-center justify-between rounded-lg bg-panel px-3 py-2 text-sm">
              <span className="flex items-center gap-2"><Svg i="check" className="size-4" />
                {settings.keySource === 'environment' ? 'Using ANTHROPIC_API_KEY from the environment' : 'Key saved'}
              </span>
              {settings.keySource === 'saved' && (
                <button onClick={() => submit(null)} disabled={saving} className="text-sub hover:text-ink">Remove</button>
              )}
            </div>
          ) : null}
          {settings?.keySource !== 'saved' && (
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); submit(key) }}>
              <input id="api-key" type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-ant-…" autoFocus
                aria-label="Claude API Key" className="min-w-0 flex-1 rounded-lg border border-line bg-canvas px-3 py-2 text-sm outline-none focus:border-ink" />
              <button type="submit" disabled={!key.trim() || saving}
                className="rounded-lg bg-ink px-3 py-2 text-sm font-medium text-canvas transition hover:opacity-90 disabled:opacity-40">
                {saving ? 'Saving…' : 'Save'}
              </button>
            </form>
          )}
          {error && <p role="alert" className="text-[13px] text-rec">{error}</p>}
          <p className="text-xs leading-relaxed text-faint">
            {weak
              ? 'No system keyring is running, so the key is only obfuscated on disk. Install and unlock GNOME Keyring or KWallet for proper encryption.'
              : 'Stored encrypted in your system keyring.'}{' '}
            Create a key at console.anthropic.com.
          </p>
        </section>
      </div>
    </div>
  )
}
