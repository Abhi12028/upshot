import { useCallback, useEffect, useRef, useState } from 'react'
import type { Levels, Meeting } from '../../shared/types'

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
  mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>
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

  const refresh = useCallback(async () => {
    const list = await api.list()
    setMeetings(list)
    return list
  }, [])

  useEffect(() => {
    refresh().then((list) => setSelectedId((id) => id ?? list[0]?.id ?? null))
    return api.onProblem(setProblem)
  }, [refresh])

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
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [toggle])

  const save = useCallback((id: string, patch: { title?: string; notes?: string }) => {
    setMeetings((ms) => ms.map((m) => (m.id === id ? { ...m, ...patch } : m)))
    api.update(id, patch).catch((e) => setProblem(`Couldn't save: ${errorText(e)}`))
  }, [])

  const selected = meetings.find((m) => m.id === selectedId) ?? null
  const recording = meetings.find((m) => m.id === recordingId) ?? null

  return (
    <div className="flex h-full bg-canvas text-ink">
      <Sidebar meetings={meetings} selectedId={selectedId} recordingId={recordingId} busy={busy}
        onSelect={setSelectedId} onNew={toggle} />

      <main className="relative flex min-w-0 flex-1 flex-col">
        {problem && (
          <div role="alert" className="mx-6 mt-4 flex items-start gap-3 rounded-lg bg-rec-soft px-4 py-3 text-sm text-ink">
            <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-rec" />
            <p className="flex-1" data-selectable>{problem}</p>
            <button onClick={() => setProblem(null)} className="text-sub hover:text-ink">Dismiss</button>
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto">
          {selected
            ? <MeetingView key={selected.id} meeting={selected} live={selected.id === recordingId} onSave={save} />
            : <Empty hasMeetings={meetings.length > 0} busy={busy} onStart={toggle} />}
        </div>

        {recording && <RecorderBar meeting={recording} busy={busy} onStop={toggle}
          onJump={() => setSelectedId(recording.id)} showJump={selectedId !== recording.id} />}
      </main>
    </div>
  )
}

/* ---------- sidebar ---------- */

function Sidebar(p: {
  meetings: Meeting[]; selectedId: string | null; recordingId: string | null; busy: boolean
  onSelect: (id: string) => void; onNew: () => void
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

function MeetingView({ meeting, live, onSave }: {
  meeting: Meeting; live: boolean; onSave: (id: string, p: { title?: string; notes?: string }) => void
}) {
  const [title, setTitle] = useState(meeting.title)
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
        <input value={title} onChange={(e) => setTitle(e.target.value)} onBlur={saveTitle}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          placeholder="Untitled meeting" aria-label="Meeting title" maxLength={200}
          className="w-full bg-transparent text-[30px] leading-tight font-semibold tracking-tight outline-none placeholder:text-faint" />
      </header>

      {meeting.status === 'done' && meeting.durationMs != null && <Player id={meeting.id} durationMs={meeting.durationMs} />}
      {live && (
        <p className="flex items-center gap-2 text-sm text-sub">
          <span className="breathe size-2 rounded-full bg-rec" />
          Listening to your microphone and system audio. Take notes below as you go.
        </p>
      )}

      <textarea value={notes} onChange={(e) => setNotes(e.target.value)} aria-label="Notes"
        placeholder={live ? 'Jot down anything worth remembering…' : 'Add notes…'} autoFocus={live}
        className="field-sizing-content min-h-48 w-full resize-none bg-transparent text-[15px] leading-7 outline-none placeholder:text-faint" />
    </article>
  )
}

function Player({ id, durationMs }: { id: string; durationMs: number }) {
  const audio = useRef<HTMLAudioElement>(null)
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
        onTimeUpdate={(e) => setT(e.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} />
    </div>
  )
}

/* ---------- recorder bar ---------- */

function RecorderBar({ meeting, busy, onStop, onJump, showJump }: {
  meeting: Meeting; busy: boolean; onStop: () => void; onJump: () => void; showJump: boolean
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
