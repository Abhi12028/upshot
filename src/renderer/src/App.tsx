import { useCallback, useEffect, useRef, useState } from 'react'
import type { AiNotes, AiState, CalEvent, CalState, DetectEvent, Levels, Line, Meeting, SearchHit, Settings, Template, TxState, TxStatus } from '../../shared/types'

const api = window.api

/* ---------- formatting ---------- */

const pad = (n: number) => String(n).padStart(2, '0')
function clock(sec: number) {
  const s = Math.max(0, Math.floor(sec))
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60)
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`
}
const mins = (ms: number) => (ms < 60_000 ? '<1m' : `${Math.round(ms / 60_000)}m`)
function hoursMins(ms: number) {
  const m = Math.round(ms / 60_000)
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`
}
const time = (ts: number) => new Date(ts).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
function dayLabel(ts: number) {
  const d = new Date(ts), today = new Date()
  const days = Math.round((new Date(today.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 864e5)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
}
const shortDate = (ts: number) => new Date(ts).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
const errorText = (e: unknown) =>
  String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
const titleOf = (m: Meeting) => m.title.trim() || 'Untitled meeting'
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('')
const AVATAR = ['bg-primary', 'bg-them', 'bg-ai', 'bg-faint']
const avatarOf = (name: string) => AVATAR[[...name].reduce((h, c) => h + c.charCodeAt(0), 0) % AVATAR.length]

/* ---------- icons ---------- */

const Icon = {
  play: <path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none" />,
  pause: <path d="M8 5h3v14H8zM13 5h3v14h-3z" fill="currentColor" stroke="none" />,
  gear: <><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" /></>,
  sparkle: <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" fill="currentColor" stroke="none" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  home: <path d="M4 10.5L12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z" />,
  search: <><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></>,
  panel: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M15 4v16" /></>
}
const Svg = ({ i, className = 'size-4' }: { i: keyof typeof Icon; className?: string }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {Icon[i]}
  </svg>
)
const Kbd = ({ children }: { children: string }) => (
  <kbd className="rounded-[5px] bg-current/10 px-1.5 py-px font-mono text-[11px] font-medium">{children}</kbd>
)

const QUOTE = 'M38 32a10 10 0 0 1 10 10c0 12-6 21-17 26a2.5 2.5 0 0 1-2.6-4.2c5-4 7.6-8.4 8-12.6a10 10 0 0 1 1.6-19.2z'
/** The Upshot mark; follows the theme (olive with cream quotes, or chartreuse with dark quotes). Source: resources/icon.svg */
const Logo = ({ className = 'size-7' }: { className?: string }) => (
  <svg viewBox="0 0 100 100" className={className} aria-hidden>
    <defs>
      <linearGradient id="upshot-logo" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" style={{ stopColor: 'color-mix(in srgb, var(--primary) 85%, white)' }} />
        <stop offset="1" style={{ stopColor: 'color-mix(in srgb, var(--primary) 85%, black)' }} />
      </linearGradient>
    </defs>
    <path d="M50 0C88 0 100 12 100 50S88 100 50 100 0 88 0 50 12 0 50 0Z" fill="url(#upshot-logo)" />
    <g fill="var(--canvas)" transform="translate(-1 0)"><path d={QUOTE} /><path transform="translate(26 0)" d={QUOTE} /></g>
  </svg>
)

const Pill = ({ tone, dot, children }: { tone: string; dot?: string; children: React.ReactNode }) => (
  <span className={`inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium ${tone}`}>
    {dot && <span className={`size-1.5 rounded-full ${dot}`} />}{children}
  </span>
)
const Speaker = ({ track }: { track: Line['track'] }) => (
  <span className={`rounded-md px-1.5 py-px text-xs font-semibold ${track === 'you' ? 'bg-primary-soft text-primary-ink' : 'bg-them-soft text-them-ink'}`}>
    {track === 'you' ? 'You' : 'Them'}
  </span>
)

/* ---------- app ---------- */

export default function App() {
  const [meetings, setMeetings] = useState<Meeting[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null) // null = Home
  const [recordingId, setRecordingId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [txs, setTxs] = useState<Record<string, TxState>>({})
  const [showTx, setShowTx] = useState(() => { try { return localStorage.getItem('nt.tx') !== '0' } catch { return true } })
  const audio = useRef<HTMLAudioElement | null>(null)
  const [playMs, setPlayMs] = useState<number | null>(null)
  const [ais, setAis] = useState<Record<string, AiState>>({})
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [cal, setCal] = useState<CalState>({ connected: false, events: [] })
  const [detected, setDetected] = useState<DetectEvent | null>(null)
  const [seek, setSeek] = useState<{ id: string; ms: number } | null>(null)

  const refresh = useCallback(async () => {
    const list = await api.list()
    setMeetings(list)
    return list
  }, [])

  useEffect(() => {
    refresh()
    const offs = [
      api.onProblem(setProblem),
      api.onTranscript((id, st) => setTxs((t) => ({ ...t, [id]: st }))),
      api.onAi((id, st) => { setAis((a) => ({ ...a, [id]: st })); refresh() }), // refresh picks up an AI-written title
      api.onCalendar(setCal),
      api.onDetect((e) => setDetected(e.kind === 'clear' ? null : e))
    ]
    api.getCalendar().then(setCal)
    return () => offs.forEach((off) => off())
  }, [refresh])

  // load a meeting's saved transcript and notes the first time it's opened
  useEffect(() => {
    if (selectedId && !txs[selectedId]) api.getTranscript(selectedId).then((st) => setTxs((t) => (t[selectedId] ? t : { ...t, [selectedId]: st })))
    if (selectedId && !ais[selectedId]) api.getAi(selectedId).then((st) => setAis((a) => (a[selectedId] ? a : { ...a, [selectedId]: st })))
    setPlayMs(null)
  }, [selectedId, txs, ais])

  // Home lists action items from every meeting, so it needs every meeting's notes
  const asked = useRef(new Set<string>())
  useEffect(() => {
    if (selectedId) return
    for (const m of meetings) {
      if (asked.current.has(m.id)) continue
      asked.current.add(m.id)
      api.getAi(m.id).then((st) => setAis((a) => (a[m.id] ? a : { ...a, [m.id]: st })))
    }
  }, [selectedId, meetings])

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

  // recording started or stopped by any route: a pending "start?" / "call ended?" card is moot
  useEffect(() => setDetected(null), [recordingId])

  // a click on the "meeting detected" / "call ended" desktop notification
  useEffect(() => api.onCommand((cmd) => {
    setDetected(null)
    if ((cmd === 'start') !== !!recordingId) toggle()
  }), [recordingId, toggle])

  // opening a search hit cues the recording to that sentence
  useEffect(() => {
    if (!seek || seek.id !== selectedId) return
    const a = audio.current
    if (!a) return
    const go = () => { a.currentTime = seek.ms / 1000; setPlayMs(seek.ms) }
    if (a.readyState > 0) go()
    else a.addEventListener('loadedmetadata', go, { once: true })
    setSeek(null)
  }, [seek, selectedId, meetings])

  const openHit = useCallback((h: SearchHit) => {
    setSearchOpen(false)
    setSelectedId(h.meetingId)
    if (h.atMs != null) {
      setSeek({ id: h.meetingId, ms: h.atMs })
      setShowTx(true)
    }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.closest('input, textarea, select, [contenteditable]') !== null)
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); toggle() }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 't') { e.preventDefault(); toggleTx() }
      if ((e.ctrlKey || e.metaKey) && e.key === ',') { e.preventDefault(); setSettingsOpen(true) }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearchOpen(true) }
      // Alt+Up/Down walks the sidebar list (newest first); Home sits above the first meeting
      if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault()
        const i = selectedId ? meetings.findIndex((m) => m.id === selectedId) : -1
        const j = Math.min(meetings.length - 1, Math.max(-1, i + (e.key === 'ArrowDown' ? 1 : -1)))
        setSelectedId(j < 0 ? null : meetings[j].id)
      }
      if (e.key === ' ' && !typing && !(e.target instanceof HTMLButtonElement) && audio.current) {
        e.preventDefault()
        if (audio.current.paused) audio.current.play()
        else audio.current.pause()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [toggle, toggleTx, selectedId, meetings])

  const save = useCallback((id: string, patch: { title?: string; notes?: string }) => {
    setMeetings((ms) => ms.map((m) => (m.id === id ? { ...m, ...patch } : m)))
    api.update(id, patch).catch((e) => setProblem(`Couldn't save: ${errorText(e)}`))
  }, [])

  const selected = meetings.find((m) => m.id === selectedId) ?? null
  const recording = meetings.find((m) => m.id === recordingId) ?? null
  const live = !!selected && selected.id === recordingId
  const ai = selected ? ais[selected.id] : undefined
  const tx = selected ? txs[selected.id]?.status : undefined

  return (
    <div className="flex h-full bg-canvas text-ink">
      <Sidebar meetings={meetings} selectedId={selectedId} recordingId={recordingId} busy={busy}
        onSelect={setSelectedId} onRecord={toggle} onSettings={() => setSettingsOpen(true)} onSearch={() => setSearchOpen(true)} />
      {settingsOpen && <SettingsDialog onClose={() => setSettingsOpen(false)} cal={cal} />}
      {searchOpen && <SearchPalette onClose={() => setSearchOpen(false)} onOpen={openHit} />}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex min-h-13 flex-wrap items-center gap-2.5 border-b border-line bg-card px-6">
          {selected ? (<>
            <button onClick={() => setSelectedId(null)} className="text-[13px] text-sub hover:text-ink">Meetings</button>
            <span className="text-faint">/</span>
            <span className="max-w-80 truncate text-[13px] font-medium">{titleOf(selected)}</span>
            {live ? <Pill tone="bg-rec-soft text-rec-ink" dot="bg-rec pulse">Recording</Pill>
              : ai?.phase === 'working' ? <Pill tone="bg-ai-soft text-ai-ink" dot="bg-ai breathe">Writing notes</Pill>
              : tx && tx.phase !== 'idle' && tx.phase !== 'live' ? <Pill tone="bg-primary-soft text-primary-ink" dot="bg-primary breathe">Transcribing</Pill>
              : ai?.notes ? <Pill tone="bg-ai-soft text-ai-ink" dot="bg-ai">AI notes ready</Pill> : null}
            {live && <Pill tone="bg-panel text-sub">Local only</Pill>}
            <span className="flex-1" />
            <button onClick={toggleTx} aria-pressed={showTx}
              className={`flex h-8 items-center gap-2 rounded-lg px-2.5 text-[13px] font-medium transition ${showTx ? 'bg-panel text-ink' : 'text-sub hover:bg-panel hover:text-ink'}`}>
              <Svg i="panel" className="size-3.5" />Transcript<Kbd>⌃T</Kbd>
            </button>
          </>) : <span className="text-[13px] font-medium">Home</span>}
        </header>

        {problem && (
          <div role="alert" className="mx-6 mt-4 flex items-start gap-3 rounded-xl bg-rec-soft px-4 py-3 text-sm text-rec-ink">
            <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-rec" />
            <p className="flex-1" data-selectable>{problem}</p>
            <button onClick={() => setProblem(null)} className="font-medium hover:underline">Dismiss</button>
          </div>
        )}

        <div className="flex min-h-0 flex-1">
          <div className="relative flex min-w-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 overflow-y-auto">
              {selected
                ? <MeetingView key={selected.id} meeting={selected} live={live} onSave={save} lines={txs[selected.id]?.transcript?.lines ?? []}
                    audio={audio} onTime={setPlayMs} ai={ai} onSettings={() => setSettingsOpen(true)} />
                : <Home meetings={meetings} ais={ais} recordingId={recordingId} busy={busy} onStart={toggle} onOpen={setSelectedId}
                    cal={cal} onSettings={() => setSettingsOpen(true)} />}
            </div>
            {detected && <DetectCard e={detected} busy={busy}
              onAccept={() => { setDetected(null); if ((detected.kind === 'started') !== !!recordingId) toggle() }}
              onDismiss={() => { setDetected(null); if (detected.kind === 'started') api.dismissDetect() }} />}
            {recording && <RecorderBar meeting={recording} busy={busy} onStop={toggle} tx={txs[recording.id]?.status}
              onJump={() => setSelectedId(recording.id)} showJump={selectedId !== recording.id} />}
          </div>
          {selected && showTx && (
            <TranscriptPane key={selected.id} state={txs[selected.id]} live={live}
              playable={selected.status === 'done'} playMs={playMs} onClose={toggleTx}
              onTranscribe={() => api.transcribe(selected.id)}
              onSeek={(ms) => { const a = audio.current; if (a) { a.currentTime = ms / 1000; a.play() } }} />
          )}
        </div>
      </div>
    </div>
  )
}

/* ---------- sidebar ---------- */

function Sidebar(p: {
  meetings: Meeting[]; selectedId: string | null; recordingId: string | null; busy: boolean
  onSelect: (id: string | null) => void; onRecord: () => void; onSettings: () => void; onSearch: () => void
}) {
  const groups: [string, Meeting[]][] = []
  for (const m of p.meetings) {
    const label = dayLabel(m.startedAt)
    const last = groups.at(-1)
    if (last?.[0] === label) last[1].push(m)
    else groups.push([label, [m]])
  }
  const row = 'flex h-[34px] w-full items-center gap-2 rounded-lg px-2.5 text-left text-[13px] transition'

  return (
    <aside className="flex w-62 shrink-0 flex-col gap-1 border-r border-line bg-panel px-3 py-4">
      <div className="flex items-center gap-2.5 px-2 pt-1 pb-3.5">
        <Logo />
        <span className="text-[17px] font-bold tracking-[-0.03em]">Upshot</span>
      </div>

      <button onClick={p.onRecord} disabled={p.busy}
        className={`flex h-10 items-center justify-center gap-2 rounded-[10px] text-sm font-medium shadow-[inset_0_1px_0_rgb(255_255_255/.2),0_1px_2px_rgb(0_0_0/.15)] transition active:scale-[.98] disabled:opacity-50 ${p.recordingId ? 'bg-rec-strong text-on-rec' : 'bg-primary text-on-primary hover:opacity-95'}`}>
        {p.recordingId ? <span className="size-2.5 rounded-[2px] bg-current" /> : <span className="size-2 rounded-full bg-current" />}
        {p.busy ? 'Saving…' : p.recordingId ? 'Stop recording' : 'Record meeting'}
        <Kbd>⌃↵</Kbd>
      </button>

      <button onClick={p.onSearch} aria-label="Search meetings"
        className="mt-2 mb-1.5 flex h-9 items-center gap-2 rounded-[9px] border border-line bg-card px-2.5 text-left text-faint transition hover:border-primary">
        <Svg i="search" className="size-3.5" />
        <span className="flex-1 text-[13px]">Search everything</span>
        <Kbd>⌃K</Kbd>
      </button>

      <button onClick={() => p.onSelect(null)}
        className={`${row} ${p.selectedId === null ? 'bg-card font-medium shadow-[0_1px_2px_rgb(0_0_0/.08)]' : 'hover:bg-card/60'}`}>
        <Svg i="home" className="size-3.5 text-sub" /><span className="flex-1">Home</span>
        <span className="font-mono text-xs text-sub">{p.meetings.length || ''}</span>
      </button>

      <nav className="mt-3 flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto">
        {groups.map(([label, items]) => (
          <section key={label} className="flex flex-col gap-px">
            <h3 className="px-2.5 pb-1 text-xs font-medium text-sub">{label}</h3>
            {items.map((m) => {
              const rec = m.id === p.recordingId
              const active = m.id === p.selectedId
              return (
                <button key={m.id} onClick={() => p.onSelect(m.id)}
                  className={`${row} ${rec ? 'bg-rec-soft font-medium text-rec-ink' : active ? 'bg-primary-soft font-medium text-primary-ink' : 'hover:bg-card/60'}`}>
                  {rec && <span className="pulse size-1.5 shrink-0 rounded-full bg-rec" />}
                  <span className={`min-w-0 flex-1 truncate ${!m.title.trim() && !active && !rec ? 'text-sub' : ''}`}>{rec ? 'Recording…' : titleOf(m)}</span>
                  {!rec && m.durationMs != null && <span className="font-mono text-[11px] text-faint">{mins(m.durationMs)}</span>}
                </button>
              )
            })}
          </section>
        ))}
      </nav>

      <button onClick={p.onSettings} className={`${row} h-9 text-sub hover:bg-card/60 hover:text-ink`}>
        <Svg i="gear" className="size-3.5" /><span className="flex-1">Settings</span><Kbd>⌃,</Kbd>
      </button>
    </aside>
  )
}

/* ---------- home ---------- */

function Home({ meetings, ais, recordingId, busy, onStart, onOpen, cal, onSettings }: {
  meetings: Meeting[]; ais: Record<string, AiState>; recordingId: string | null; busy: boolean
  onStart: () => void; onOpen: (id: string) => void; cal: CalState; onSettings: () => void
}) {
  const now = new Date()
  const hour = now.getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
  const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7)).getTime() // Monday
  const thisWeek = meetings.filter((m) => m.startedAt >= weekStart)
  const open = meetings.flatMap((m) => (ais[m.id]?.notes?.actionItems ?? [])
    .map((a, index) => ({ ...a, index, meeting: m }))
    .filter((a) => !a.done))
  const withNotes = meetings.filter((m) => ais[m.id]?.notes).length

  const stats = [
    { label: 'Meetings this week', value: String(thisWeek.length), note: `${meetings.length} in total` },
    { label: 'Recorded this week', value: hoursMins(thisWeek.reduce((t, m) => t + (m.durationMs ?? 0), 0)), note: 'audio stays on this computer' },
    { label: 'Open action items', value: String(open.length), note: open.length ? `across ${new Set(open.map((a) => a.meeting.id)).size} meetings` : 'all clear', tone: open.length ? 'text-due-ink' : '' },
    { label: 'Meetings with AI notes', value: String(withNotes), note: 'written by Claude', tone: 'text-primary' }
  ]

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-7 px-12 pt-10 pb-24">
      <header className="flex flex-col gap-1.5">
        <span className="font-mono text-xs text-sub uppercase">
          {now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
        </span>
        <h1 className="text-4xl font-bold tracking-[-0.035em]">{greeting}</h1>
      </header>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className="flex flex-col gap-1.5 rounded-2xl border border-line bg-card px-4.5 py-4">
            <span className="text-xs text-sub">{s.label}</span>
            <span className={`font-mono text-[28px] leading-none font-medium tracking-[-0.03em] ${s.tone ?? ''}`}>{s.value}</span>
            <span className="text-xs text-faint">{s.note}</span>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-start gap-5">
        <section className="flex min-w-0 flex-[3_1_420px] flex-col overflow-hidden rounded-2xl border border-line bg-card">
          <h2 className="border-b border-line-soft px-4.5 py-3.5 text-base font-semibold">Open action items</h2>
          {open.slice(0, 8).map((a) => (
            <div key={`${a.meeting.id}-${a.index}`} className="flex min-h-14 items-center gap-3 border-b border-line-soft px-4.5 py-2 last:border-0">
              <input type="checkbox" checked={false} onChange={() => api.setActionDone(a.meeting.id, a.index, true)}
                aria-label={`Mark done: ${a.task}`} className="size-4.5 shrink-0 cursor-pointer accent-primary" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-sm" data-selectable>{a.owner && <span className="font-medium">{a.owner}: </span>}{a.task}</span>
                <button onClick={() => onOpen(a.meeting.id)} className="self-start text-xs text-faint hover:text-primary-ink hover:underline">
                  from {titleOf(a.meeting)} · {dayLabel(a.meeting.startedAt)}
                </button>
              </span>
              {a.due && <span className="shrink-0 rounded-md bg-due-soft px-2 py-0.5 font-mono text-xs text-due-ink">{a.due}</span>}
            </div>
          ))}
          {!open.length && (
            <p className="px-4.5 py-6 text-sm leading-relaxed text-sub">
              {withNotes ? 'Nothing open. Every action item from your meetings is done.' : 'Action items appear here once Claude writes notes for a meeting.'}
            </p>
          )}
          {open.length > 8 && <p className="px-4.5 py-3 text-xs text-sub">+{open.length - 8} more in older meetings</p>}
        </section>

        <div className="flex min-w-0 flex-[2_1_300px] flex-col gap-5">
          <UpNext cal={cal} recordingId={recordingId} busy={busy} onStart={onStart} onSettings={onSettings} />
          {!cal.events.some((e) => e.end > Date.now()) && <section className="flex flex-col gap-2.5 rounded-2xl bg-primary p-4.5 text-on-primary">
            <h2 className="text-lg font-semibold">{meetings.length ? 'Next call coming up?' : 'Record your first meeting'}</h2>
            <p className="text-[13px] leading-relaxed opacity-85">
              Upshot records your microphone and everything your speakers play, so it works with any call app. No bot joins, and the audio stays on this computer.
            </p>
            <button onClick={onStart} disabled={busy || !!recordingId}
              className="mt-1 flex h-9.5 items-center gap-2 self-start rounded-[10px] bg-canvas px-3.5 text-sm font-semibold text-primary-ink transition active:scale-95 disabled:opacity-60">
              <span className="size-2 rounded-full bg-rec" />{recordingId ? 'Recording…' : 'Start recording'}<Kbd>⌃↵</Kbd>
            </button>
            {!cal.connected && (
              <button onClick={onSettings} className="self-start text-xs font-medium underline-offset-2 opacity-85 hover:underline">
                Connect your calendar to see what's next
              </button>
            )}
          </section>}

          {meetings.length > 0 && (
            <section className="flex flex-col overflow-hidden rounded-2xl border border-line bg-card">
              <h2 className="border-b border-line-soft px-4.5 py-3.5 text-base font-semibold">Recent meetings</h2>
              {meetings.slice(0, 5).map((m) => (
                <button key={m.id} onClick={() => onOpen(m.id)}
                  className="flex min-h-13 items-center gap-3 border-b border-line-soft px-4.5 py-2 text-left transition last:border-0 hover:bg-panel/60">
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className={`truncate text-sm font-medium ${m.title.trim() ? '' : 'text-sub'}`}>{titleOf(m)}</span>
                    <span className="font-mono text-[11px] text-faint">{dayLabel(m.startedAt)} {time(m.startedAt)}{m.durationMs != null && ` · ${clock(m.durationMs / 1000)}`}</span>
                  </span>
                  {m.id === recordingId ? <Pill tone="bg-rec-soft text-rec-ink" dot="bg-rec pulse">Recording</Pill>
                    : ais[m.id]?.notes ? <Pill tone="bg-ai-soft text-ai-ink">AI notes</Pill>
                    : <Pill tone="bg-panel text-sub">Notes only</Pill>}
                </button>
              ))}
            </section>
          )}
        </div>
      </div>
    </div>
  )
}

/* ---------- meeting ---------- */

function MeetingView({ meeting, live, onSave, lines, audio, onTime, ai, onSettings }: {
  meeting: Meeting; live: boolean; onSave: (id: string, p: { title?: string; notes?: string }) => void; lines: Line[]
  audio: React.RefObject<HTMLAudioElement | null>; onTime: (ms: number) => void
  ai?: AiState; onSettings: () => void
}) {
  const [title, setTitle] = useState(meeting.title)
  const titleInput = useRef<HTMLInputElement>(null)
  // pick up a title Claude wrote, unless the user is typing in the field
  useEffect(() => { if (document.activeElement !== titleInput.current) setTitle(meeting.title) }, [meeting.title])
  const [tab, setTab] = useState<'ai' | 'mine' | null>(null)
  const view = live ? 'mine' : tab ?? (ai?.notes || ai?.phase === 'working' ? 'ai' : 'mine')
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

  // share of speaking time per side, from the transcript
  const talk = { you: 0, them: 0 }
  for (const l of lines) talk[l.track] += l.endMs - l.startMs
  const talkTotal = talk.you + talk.them

  return (
    <article className="mx-auto flex max-w-3xl flex-col gap-7 px-12 pt-10 pb-40">
      <header className="flex flex-col gap-4.5">
        <input ref={titleInput} value={title} onChange={(e) => setTitle(e.target.value)} onBlur={saveTitle}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          placeholder="Untitled meeting" aria-label="Meeting title" maxLength={200} autoFocus={live}
          className="w-full bg-transparent text-[40px] leading-tight font-bold tracking-[-0.035em] outline-none placeholder:text-faint" />
        <dl className="grid grid-cols-[120px_minmax(0,1fr)] gap-y-2.5 text-[13px]">
          <dt className="text-sub">Date</dt>
          <dd className="font-mono">{shortDate(meeting.startedAt)} · {time(meeting.startedAt)}{meeting.endedAt && `–${time(meeting.endedAt)}`}</dd>
          {meeting.durationMs != null && (<><dt className="text-sub">Duration</dt><dd className="font-mono">{clock(meeting.durationMs / 1000)}</dd></>)}
          {talkTotal > 0 && (<>
            <dt className="text-sub">Speakers</dt>
            <dd className="flex gap-1.5">
              <span className="rounded-md bg-primary-soft px-2 py-px font-medium text-primary-ink">You · {Math.round((talk.you / talkTotal) * 100)}%</span>
              <span className="rounded-md bg-them-soft px-2 py-px font-medium text-them-ink">Them · {Math.round((talk.them / talkTotal) * 100)}%</span>
            </dd>
          </>)}
          <dt className="text-sub">Privacy</dt>
          <dd className="text-sub">Audio stays on this computer{ai?.notes && ' · transcript text sent to Claude'}</dd>
        </dl>
      </header>

      {meeting.status === 'done' && meeting.durationMs != null && <Player id={meeting.id} durationMs={meeting.durationMs} audio={audio} onTime={onTime} />}
      {live && <LiveStrip meeting={meeting} />}

      {!live && meeting.status === 'done' && (
        <div role="tablist" className="flex gap-6 border-b border-line">
          {(['ai', 'mine'] as const).map((t) => (
            <button key={t} role="tab" aria-selected={view === t} onClick={() => setTab(t)}
              className={`-mb-px flex h-10 items-center gap-1.5 text-sm transition ${view === t ? 'font-semibold text-ink shadow-[inset_0_-2px_0_var(--primary)]' : 'font-medium text-sub hover:text-ink'}`}>
              {t === 'ai' ? <><Svg i="sparkle" className="size-3.5 text-ai" />AI notes</> : 'My notes'}
            </button>
          ))}
        </div>
      )}

      {view === 'ai'
        ? <AiNotesView id={meeting.id} ai={ai} onSettings={onSettings} />
        : <div className="flex flex-col rounded-2xl border border-line bg-card">
            {live && <p className="border-b border-line-soft px-5 py-2.5 text-xs text-sub">Your notes · Claude combines them with the transcript afterwards</p>}
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} aria-label="Notes"
              placeholder={live ? 'Jot down decisions, owners and anything worth remembering…' : 'Add notes…'} autoFocus={live && !!meeting.title}
              className="field-sizing-content min-h-72 w-full resize-none bg-transparent px-5 py-4 text-[15px] leading-7 outline-none placeholder:text-faint" />
          </div>}
    </article>
  )
}

/** Big timer and per-side meters shown at the top of a meeting while it's being recorded. */
function LiveStrip({ meeting }: { meeting: Meeting }) {
  const [levels, setLevels] = useState<Levels>({ you: 0, them: 0 })
  const [now, setNow] = useState(Date.now())
  useEffect(() => api.onLevels(setLevels), [])
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t) }, [])
  return (
    <div className="flex flex-wrap items-center gap-7 rounded-2xl border border-line bg-card px-5 py-4 shadow-[0_1px_2px_rgb(0_0_0/.04)]">
      <div className="flex flex-col gap-0.5">
        <span className="text-xs text-sub">Elapsed</span>
        <span className="font-mono text-[28px] leading-none font-medium tracking-[-0.02em] tabular-nums">{clock((now - meeting.startedAt) / 1000)}</span>
      </div>
      <Meter track="you" level={levels.you} big />
      <Meter track="them" level={levels.them} big />
      <p className="ml-auto max-w-56 text-right text-xs leading-relaxed text-sub">Listening to your microphone and system audio. No bot joins the call.</p>
    </div>
  )
}

function Player({ id, durationMs, audio, onTime }: {
  id: string; durationMs: number; audio: React.RefObject<HTMLAudioElement | null>; onTime: (ms: number) => void
}) {
  const [t, setT] = useState(0)
  const [playing, setPlaying] = useState(false)
  const total = durationMs / 1000

  // ponytail: a styled range, not a real waveform; drawing one needs the audio decoded to peaks first
  return (
    <div className="flex h-14 items-center gap-3.5 rounded-2xl border border-line bg-card pr-4 pl-2.5 shadow-[0_1px_2px_rgb(0_0_0/.04)]">
      <button onClick={() => (audio.current!.paused ? audio.current!.play() : audio.current!.pause())}
        aria-label={playing ? 'Pause' : 'Play'}
        className="grid size-9 shrink-0 place-items-center rounded-full bg-ink text-canvas transition active:scale-90">
        <Svg i={playing ? 'pause' : 'play'} className="size-3.5" />
      </button>
      <span className="w-12 font-mono text-xs font-medium tabular-nums">{clock(t)}</span>
      <input type="range" min={0} max={total || 1} step={0.05} value={t} aria-label="Seek"
        onChange={(e) => { audio.current!.currentTime = +e.target.value; setT(+e.target.value) }}
        className="h-1 min-w-0 flex-1 cursor-pointer accent-primary" />
      <span className="w-12 text-right font-mono text-xs text-sub tabular-nums">{clock(total)}</span>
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
    <div className="rise absolute inset-x-0 bottom-6 mx-auto flex w-fit items-center gap-5 rounded-2xl border border-line bg-card py-2 pr-2 pl-4 shadow-[0_12px_40px_rgb(0_0_0/.14)]">
      <button onClick={onJump} disabled={!showJump} title={showJump ? 'Go to the meeting being recorded' : undefined}
        className="flex items-center gap-2.5 font-mono text-base font-medium tabular-nums">
        <span className="pulse size-2.5 rounded-full bg-rec" />
        {clock((now - meeting.startedAt) / 1000)}
      </button>
      <Meter track="you" level={levels.you} />
      <Meter track="them" level={levels.them} />
      {tx && (
        <span className="flex items-center gap-1.5 border-l border-line pl-4 text-xs font-medium tabular-nums" title={tx.message}>
          {tx.message ? <span className="text-rec-ink">Transcript off</span>
            : tx.pending > 2 ? <span className="text-due-ink">Catching up · {tx.pending}</span>
            : <><span className="size-1.5 rounded-full bg-done" /><span className="text-done-ink">Transcript keeping up</span></>}
        </span>
      )}
      <button onClick={onStop} disabled={busy}
        className="flex h-10 items-center gap-2 rounded-xl bg-rec-strong px-4 text-sm font-medium text-on-rec transition hover:opacity-95 active:scale-95 disabled:opacity-50">
        <span className="size-2.5 rounded-[2px] bg-current" />
        {busy ? 'Saving…' : 'Stop'}
      </button>
    </div>
  )
}

const BARS = [0.08, 0.2, 0.32, 0.44, 0.56, 0.68, 0.8]
function Meter({ track, level, big }: { track: Line['track']; level: number; big?: boolean }) {
  return (
    <div className={`flex gap-2 ${big ? 'flex-col' : 'items-center'}`} title={`${track === 'you' ? 'You' : 'Them'}: ${Math.round(level * 100)}%`}>
      <span className="self-start"><Speaker track={track} /></span>
      <div className={`flex items-end gap-[3px] ${big ? 'h-5.5' : 'h-4'}`} aria-hidden>
        {BARS.map((th, i) => (
          <span key={i} className={`w-1 rounded-full transition-[opacity] duration-75 ${track === 'you' ? 'bg-primary' : 'bg-them'}`}
            style={{ height: `${25 + i * 12.5}%`, opacity: level > th ? 1 : 0.18 }} />
        ))}
      </div>
    </div>
  )
}

/* ---------- transcript ---------- */

type Block = { track: Line['track']; startMs: number; lines: Line[] }
const timeLeft = (sec: number) => (sec < 60 ? 'under a minute left' : `about ${Math.round(sec / 60)} min left`)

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
    <aside className="relative flex w-80 shrink-0 flex-col border-l border-line bg-card">
      <header className="flex items-center justify-between px-4.5 pt-4 pb-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          {live ? 'Live transcript' : 'Transcript'}
          {live && <span className="rounded-full bg-rec-soft px-1.5 py-px text-[10px] font-bold tracking-wide text-rec-ink">LIVE</span>}
        </h2>
        <button onClick={onClose} className="flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs text-sub hover:bg-panel hover:text-ink" aria-label="Hide transcript">
          Hide <Kbd>⌃T</Kbd>
        </button>
      </header>

      {busyLabel && (
        <div className="mx-3 mb-2 flex flex-col gap-1.5 rounded-xl border border-line bg-canvas px-3 py-2.5 text-xs">
          <span className="flex justify-between tabular-nums"><span className="font-medium">{busyLabel}</span>{progress != null && <span className="font-mono text-sub">{progress}%{status?.etaSec != null && status.done > 0 && ` · ${timeLeft(status.etaSec)}`}</span>}</span>
          <span className="h-[3px] overflow-hidden rounded-full bg-line">
            <span className={`block h-full rounded-full bg-primary transition-[width] duration-500 ${progress == null ? 'breathe w-1/3' : ''}`}
              style={progress != null ? { width: `${progress}%` } : undefined} />
          </span>
        </div>
      )}
      {status?.message && (
        <p className="mx-3 mb-2 rounded-xl bg-rec-soft px-3 py-2 text-xs leading-relaxed text-rec-ink" data-selectable>{status.message}</p>
      )}

      <div ref={box} data-selectable className="relative min-h-0 flex-1 overflow-y-auto px-2.5 pb-6"
        onScroll={(e) => { const el = e.currentTarget; setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 48) }}>
        {blocks.map((b) => (
          <section key={`${b.track}-${b.startMs}`} className="tx-in flex flex-col gap-1 rounded-xl px-2.5 py-2.5">
            <h3 className="flex items-center gap-2">
              <Speaker track={b.track} />
              <span className="font-mono text-xs text-faint tabular-nums">{clock(b.startMs / 1000)}</span>
            </h3>
            <p className="text-[13.5px] leading-relaxed">
              {b.lines.map((l) => (
                <span key={`${l.clipId}-${l.startMs}`} onClick={playable ? () => onSeek(l.startMs) : undefined}
                  className={`rounded-sm transition-colors ${playable ? 'cursor-pointer hover:bg-panel' : ''} ${playing === l ? 'bg-primary-soft text-primary-ink shadow-[0_0_0_2px_var(--primary-soft)]' : ''}`}>
                  {l.text}{' '}
                </span>
              ))}
            </p>
          </section>
        ))}

        {live && (status?.pending ?? 0) > 0 && (
          <div className="flex items-center gap-2 px-2.5 py-2" aria-label="Transcribing">
            <span className="shimmer h-2 w-28 rounded-full" /><span className="shimmer h-2 w-12 rounded-full" />
          </div>
        )}

        {!lines.length && !busyLabel && (
          <div className="flex flex-col items-start gap-3 px-2.5 py-6 text-[13px] leading-relaxed text-sub">
            {live ? <p>Lines appear here a few seconds after someone speaks.</p>
              : playable && !status?.message ? (<>
                  <p>This meeting hasn't been transcribed yet.</p>
                  <button onClick={onTranscribe} className="rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-on-primary transition hover:opacity-95 active:scale-95">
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

  const needsKey = ai?.message?.includes('Settings')
  const doneCount = n?.actionItems.filter((a) => a.done).length ?? 0
  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        <label className="flex items-center gap-2 text-sub">
          Meeting type
          <select value={template} onChange={(e) => setTemplate(e.target.value as Template)} disabled={working}
            className="h-8 rounded-lg border border-line bg-card px-2 text-ink outline-none focus:border-primary">
            {Object.entries(TEMPLATE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <span className="flex-1" />
        {n && !working && (
          <button onClick={copy} className="h-8 rounded-lg border border-line bg-card px-3 font-medium transition hover:bg-panel">
            {copied ? 'Copied' : 'Copy as Markdown'}
          </button>
        )}
        <button onClick={() => api.generateAi(id, template)} disabled={working}
          className="flex h-8 items-center gap-1.5 rounded-lg bg-ai px-3 font-medium text-on-primary transition hover:opacity-95 active:scale-95 disabled:opacity-50">
          <Svg i="sparkle" className="size-3.5" />{working ? 'Writing…' : n ? 'Regenerate' : 'Generate notes'}
        </button>
      </div>

      {ai?.message && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-xl bg-rec-soft px-4 py-3 text-sm text-rec-ink">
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
          Claude combines what you wrote with the transcript into structured notes, decisions and action items. Your audio stays on this computer; only the text is sent.
        </p>
      )}

      {n && (
        <article data-selectable className={`flex flex-col gap-7 transition-opacity ${working ? 'opacity-40' : ''}`}>
          <section className="flex flex-col gap-2 rounded-2xl bg-ai-soft px-5 py-4.5">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-ai-ink"><Svg i="sparkle" className="size-3" />TL;DR</span>
            <p className="text-base leading-relaxed">{n.overview}</p>
          </section>

          {n.sections.map((sec, i) => /decision/i.test(sec.heading) ? (
            <section key={i} className="flex flex-col gap-2.5">
              <h2 className="text-lg font-semibold tracking-[-0.015em]">{sec.heading}</h2>
              {sec.points.map((pt, j) => (
                <div key={j} className="flex items-start gap-3 rounded-xl border border-line bg-card px-3.5 py-3">
                  <span className="grid size-5.5 shrink-0 place-items-center rounded-md bg-due-soft font-mono text-[11px] font-medium text-due-ink">{j + 1}</span>
                  <p className="text-[15px] leading-normal">{pt.text}</p>
                </div>
              ))}
            </section>
          ) : (
            <section key={i} className="flex flex-col gap-2.5">
              <h2 className="text-lg font-semibold tracking-[-0.015em]">{sec.heading}</h2>
              <ul className="flex flex-col gap-2">
                {sec.points.map((pt, j) => (
                  <li key={j} className="flex gap-3 text-[15px] leading-relaxed">
                    <span className={`mt-2.5 size-2 shrink-0 rounded-[3px] ${pt.source === 'notes' ? 'bg-primary' : 'bg-them'}`} />
                    <span className={pt.source === 'notes' ? '' : 'text-ink/85'}>{pt.text}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}

          {n.actionItems.length > 0 && (
            <section className="flex flex-col gap-2.5">
              <h2 className="flex items-center gap-2.5 text-lg font-semibold tracking-[-0.015em]">
                Action items <span className="font-mono text-xs font-medium text-sub">{doneCount}/{n.actionItems.length}</span>
              </h2>
              <div className="overflow-hidden rounded-xl border border-line bg-card">
                <div className="grid h-8.5 grid-cols-[28px_minmax(0,1fr)_140px_80px_72px] items-center bg-panel px-3.5 text-xs font-medium text-sub">
                  <span /><span>Task</span><span>Owner</span><span>Due</span><span>Status</span>
                </div>
                {n.actionItems.map((a, i) => (
                  <label key={i} className="grid min-h-12 cursor-pointer grid-cols-[28px_minmax(0,1fr)_140px_80px_72px] items-center border-t border-line-soft px-3.5 py-2 text-sm transition hover:bg-panel/50">
                    <input type="checkbox" checked={a.done} onChange={(e) => api.setActionDone(id, i, e.target.checked)} className="size-4 cursor-pointer accent-primary" />
                    <span className={`pr-3 ${a.done ? 'text-faint line-through' : ''}`}>{a.task}</span>
                    <span className="flex min-w-0 items-center gap-2 text-[13px]">
                      {a.owner
                        ? <><span className={`grid size-5.5 shrink-0 place-items-center rounded-full text-[10px] font-semibold text-on-primary ${avatarOf(a.owner)}`}>{initials(a.owner)}</span><span className="truncate">{a.owner}</span></>
                        : <span className="text-faint">—</span>}
                    </span>
                    <span>{a.due ? <span className="rounded-md bg-due-soft px-1.5 py-0.5 font-mono text-xs text-due-ink">{a.due}</span> : <span className="text-faint">—</span>}</span>
                    <span>{a.done ? <Pill tone="bg-done-soft text-done-ink">Done</Pill> : <Pill tone="bg-panel text-sub">Open</Pill>}</span>
                  </label>
                ))}
              </div>
            </section>
          )}

          <p className="flex flex-wrap items-center gap-4 text-xs text-faint">
            <span className="flex items-center gap-1.5"><span className="size-2 rounded-[3px] bg-primary" />From your notes</span>
            <span className="flex items-center gap-1.5"><span className="size-2 rounded-[3px] bg-them" />From the transcript</span>
            <span className="ml-auto">{TEMPLATE_LABEL[n.template]} · generated {time(n.generatedAt)}</span>
          </p>
        </article>
      )}
    </section>
  )
}

/* ---------- settings ---------- */

function SettingsDialog({ onClose, cal }: { onClose: () => void; cal: CalState }) {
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
    <div className="fixed inset-0 z-20 grid place-items-center bg-black/35 p-6" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="settings-title" className="rise flex w-full max-w-md flex-col gap-5 rounded-2xl border border-line bg-card p-6 shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 id="settings-title" className="text-lg font-semibold tracking-tight">Settings</h2>
          <button onClick={onClose} className="rounded-md px-2 py-1 text-sm text-sub hover:bg-panel hover:text-ink">Close</button>
        </div>

        <section className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h3 className="text-sm font-semibold">Claude API Key</h3>
            <p className="text-[13px] leading-relaxed text-sub">
              Used to write AI notes with Claude Opus 5.5 (about $0.08 for an hour-long meeting). Only your notes and the transcript text are sent; audio never leaves this computer.
            </p>
          </div>
          {settings?.hasKey ? (
            <div className="flex items-center justify-between rounded-xl bg-done-soft px-3 py-2 text-sm text-done-ink">
              <span className="flex items-center gap-2"><Svg i="check" className="size-4" />
                {settings.keySource === 'environment' ? 'Using ANTHROPIC_API_KEY from the environment' : 'Key saved'}
              </span>
              {settings.keySource === 'saved' && (
                <button onClick={() => submit(null)} disabled={saving} className="font-medium hover:underline">Remove</button>
              )}
            </div>
          ) : null}
          {settings?.keySource !== 'saved' && (
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); submit(key) }}>
              <input id="api-key" type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-ant-…" autoFocus
                aria-label="Claude API Key" className="min-w-0 flex-1 rounded-lg border border-line bg-canvas px-3 py-2 text-sm outline-none focus:border-primary" />
              <button type="submit" disabled={!key.trim() || saving}
                className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-on-primary transition hover:opacity-95 disabled:opacity-40">
                {saving ? 'Saving…' : 'Save'}
              </button>
            </form>
          )}
          {error && <p role="alert" className="text-[13px] text-rec-ink">{error}</p>}
          <p className="text-xs leading-relaxed text-faint">
            {weak
              ? 'No system keyring is running, so the key is only obfuscated on disk. Install and unlock GNOME Keyring or KWallet for proper encryption.'
              : 'Stored encrypted in your system keyring.'}{' '}
            Create a key at console.anthropic.com.
          </p>
        </section>

        <CalendarSettings cal={cal} />
      </div>
    </div>
  )
}

/* ---------- calendar: up next ---------- */

function countdown(ev: CalEvent, now: number) {
  if (ev.start <= now) return { top: 'Now', big: 'Live' }
  const m = Math.round((ev.start - now) / 60_000)
  if (m < 60) return { top: 'In', big: `${m} min` }
  if (new Date(ev.start).toDateString() === new Date(now).toDateString()) return { top: 'Today', big: time(ev.start) }
  return { top: new Date(ev.start).toLocaleDateString(undefined, { weekday: 'short' }), big: time(ev.start) }
}

function UpNext({ cal, recordingId, busy, onStart, onSettings }: {
  cal: CalState; recordingId: string | null; busy: boolean; onStart: () => void; onSettings: () => void
}) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t) }, [])
  const upcoming = cal.events.filter((e) => e.end > now)
  const next = upcoming[0]
  if (!next) return cal.error ? (
    <button onClick={onSettings} className="rounded-2xl border border-line bg-card px-4.5 py-3.5 text-left text-[13px] text-rec-ink">{cal.error}</button>
  ) : null
  const c = countdown(next, now)
  const soon = next.start - now < 15 * 60_000
  return (
    <section className="flex flex-col overflow-hidden rounded-2xl border border-line bg-card">
      <div className="flex items-center gap-4 p-4.5">
        <div className="grid size-15 shrink-0 place-items-center rounded-xl bg-primary-soft text-center text-primary-ink">
          <span className="flex flex-col leading-tight">
            <span className="font-mono text-[10px] uppercase">{c.top}</span>
            <span className="text-[15px] font-semibold">{c.big}</span>
          </span>
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-xs text-sub">Up next</span>
          <span className="truncate text-[15px] font-semibold" data-selectable>{next.title}</span>
          {(next.attendees.length > 0 || next.platform) && (
            <span className="flex min-w-0 items-center gap-1.5 text-xs text-sub">
              <span className="flex -space-x-1">
                {next.attendees.slice(0, 3).map((a, i) => (
                  <span key={a} title={a} className={`grid size-5 place-items-center rounded-full text-[9px] font-semibold text-white ring-2 ring-card ${AVATAR[i % AVATAR.length]}`}>{initials(a)}</span>
                ))}
              </span>
              <span className="truncate">{[next.attendees.length ? `${next.attendees.length} invited` : '', next.platform].filter(Boolean).join(' · ')}</span>
            </span>
          )}
        </div>
      </div>
      {soon && !recordingId && (
        <button onClick={onStart} disabled={busy}
          className="mx-4.5 mb-4 flex h-9 items-center justify-center gap-2 rounded-[10px] bg-primary text-sm font-medium text-on-primary transition active:scale-[.98] disabled:opacity-50">
          <span className="size-2 rounded-full bg-rec" />Take notes for this meeting<Kbd>⌃↵</Kbd>
        </button>
      )}
      {upcoming.slice(1, 4).map((e) => (
        <div key={e.id} className="flex items-center gap-3 border-t border-line-soft px-4.5 py-2.5 text-[13px]">
          <span className="min-w-0 flex-1 truncate">{e.title}</span>
          <span className="shrink-0 font-mono text-[11px] text-faint">{countdown(e, now).top === 'In' ? countdown(e, now).big : `${dayLabel(e.start)} ${time(e.start)}`}</span>
        </div>
      ))}
    </section>
  )
}

/* ---------- meeting detection ---------- */

function DetectCard({ e, busy, onAccept, onDismiss }: { e: DetectEvent; busy: boolean; onAccept: () => void; onDismiss: () => void }) {
  if (e.kind === 'clear') return null
  const started = e.kind === 'started'
  return (
    <div role="alertdialog" aria-labelledby="detect-title"
      className="rise absolute top-4 right-4 z-10 flex w-80 flex-col gap-3 rounded-2xl border border-line bg-card p-4 shadow-[0_18px_40px_-16px_rgb(0_0_0/.35)]">
      <p id="detect-title" className="flex items-center gap-2 text-sm font-semibold">
        <span className={`size-2 shrink-0 rounded-full ${started ? 'pulse bg-rec' : 'bg-faint'}`} />
        {started ? `${e.app} is using your microphone` : 'Did the call end?'}
      </p>
      <p className="text-[13px] leading-relaxed text-sub">
        {started
          ? (e.event ? <>Looks like <span className="font-medium text-ink">{e.event}</span> has started. Take notes?</> : 'Looks like a call has started. Take notes?')
          : `${e.app} stopped using the microphone a minute ago.`}
      </p>
      <div className="flex gap-2">
        <button onClick={onAccept} disabled={busy} autoFocus
          className={`h-8.5 rounded-lg px-3 text-[13px] font-medium transition active:scale-95 disabled:opacity-50 ${started ? 'bg-rec-strong text-on-rec' : 'bg-primary text-on-primary'}`}>
          {started ? 'Start notes' : 'Stop recording'}
        </button>
        <button onClick={onDismiss} className="h-8.5 rounded-lg border border-line px-3 text-[13px] text-sub transition hover:text-ink">
          {started ? 'Not this time' : 'Keep recording'}
        </button>
      </div>
    </div>
  )
}

/* ---------- search ---------- */

const SOURCE: Record<SearchHit['source'], { label: string; tone: string }> = {
  title: { label: 'Title', tone: 'bg-panel text-sub' },
  notes: { label: 'My notes', tone: 'bg-primary-soft text-primary-ink' },
  ai: { label: 'AI notes', tone: 'bg-ai-soft text-ai-ink' },
  transcript: { label: 'Transcript', tone: 'bg-them-soft text-them-ink' }
}

function Highlight({ text, query }: { text: string; query: string }) {
  const terms = query.trim().split(/\s+/).filter((t) => t.length > 1).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  if (!terms.length) return <>{text}</>
  const parts = text.split(new RegExp(`(${terms.join('|')})`, 'gi'))
  return <>{parts.map((p, i) => (i % 2 ? <mark key={i} className="rounded-[3px] bg-due-soft px-0.5 text-due-ink">{p}</mark> : p))}</>
}

function SearchPalette({ onClose, onOpen }: { onClose: () => void; onOpen: (h: SearchHit) => void }) {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<SearchHit[]>([])
  const [sel, setSel] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (q.trim().length < 2) { setHits([]); return }
    const t = setTimeout(() => api.search(q).then((h) => { setHits(h); setSel(0) }), 120)
    return () => clearTimeout(t)
  }, [q])
  useEffect(() => { list.current?.querySelector(`[data-i="${sel}"]`)?.scrollIntoView({ block: 'nearest' }) }, [sel])

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') onClose()
    else if (e.key === 'ArrowDown') { e.preventDefault(); setSel((i) => Math.min(hits.length - 1, i + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((i) => Math.max(0, i - 1)) }
    else if (e.key === 'Enter' && hits[sel]) onOpen(hits[sel])
  }

  return (
    <div className="fixed inset-0 z-30 flex justify-center bg-black/35 px-6 pt-[12vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Search meetings" onKeyDown={onKey}
        className="rise flex h-fit max-h-[70vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-line bg-card shadow-2xl">
        <label className="flex items-center gap-3 border-b border-line px-4 py-3.5">
          <Svg i="search" className="size-4 text-faint" />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search titles, notes, AI notes and transcripts"
            aria-label="Search" className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint" />
        </label>
        <div ref={list} className="min-h-0 flex-1 overflow-y-auto p-1.5" data-selectable>
          {hits.map((h, i) => (
            <button key={`${h.meetingId}-${h.source}-${i}`} data-i={i} onClick={() => onOpen(h)} onMouseMove={() => setSel(i)}
              className={`flex w-full flex-col gap-1 rounded-xl px-3 py-2.5 text-left ${i === sel ? 'bg-primary-soft' : ''}`}>
              <span className="flex items-baseline justify-between gap-3">
                <span className="truncate text-sm font-semibold"><Highlight text={h.title} query={q} /></span>
                <span className="shrink-0 font-mono text-[10.5px] text-faint uppercase">
                  {dayLabel(h.startedAt)}{h.atMs != null && ` · ${clock(h.atMs / 1000)}`}
                </span>
              </span>
              {h.source !== 'title' && (
                <span className="flex items-start gap-2 text-[13px] leading-relaxed text-sub">
                  <span className={`mt-0.5 shrink-0 rounded-md px-1.5 py-px font-mono text-[10px] uppercase ${SOURCE[h.source].tone}`}>{SOURCE[h.source].label}</span>
                  <span className="min-w-0"><Highlight text={h.snippet} query={q} /></span>
                </span>
              )}
            </button>
          ))}
          {q.trim().length >= 2 && !hits.length && <p className="px-3 py-6 text-center text-sm text-sub">Nothing found for “{q.trim()}”.</p>}
          {q.trim().length < 2 && <p className="px-3 py-6 text-center text-sm text-faint">Type at least two letters.</p>}
        </div>
        <div className="flex gap-4 border-t border-line px-4 py-2 text-[11px] text-faint">
          <span>↑↓ to move</span><span>↵ to open at that moment</span><span>Esc to close</span>
        </div>
      </div>
    </div>
  )
}

function CalendarSettings({ cal }: { cal: CalState }) {
  const [link, setLink] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const submit = async (value: string | null) => {
    setSaving(true); setError(null)
    try { await api.setCalendarLink(value); setLink('') } catch (e) { setError(errorText(e)) } finally { setSaving(false) }
  }
  const week = cal.events.filter((e) => e.start < Date.now() + 7 * 86400_000).length
  return (
    <section className="flex flex-col gap-3 border-t border-line pt-5">
      <div className="flex flex-col gap-1">
        <h3 className="text-sm font-semibold">Calendar</h3>
        <p className="text-[13px] leading-relaxed text-sub">
          Shows what's up next and names each recording after its calendar event. In Google Calendar: Settings, your calendar, then
          "Secret address in iCal format". Outlook: Settings, Calendar, Shared calendars, Publish a calendar (ICS link).
        </p>
      </div>
      {cal.connected ? (
        <div className={`flex items-center justify-between rounded-xl px-3 py-2 text-sm ${cal.error ? 'bg-rec-soft text-rec-ink' : 'bg-done-soft text-done-ink'}`}>
          <span className="flex items-center gap-2">{!cal.error && <Svg i="check" className="size-4" />}
            {cal.error ?? `Connected · ${week} event${week === 1 ? '' : 's'} this week`}
          </span>
          <button onClick={() => submit(null)} disabled={saving} className="shrink-0 font-medium hover:underline">Disconnect</button>
        </div>
      ) : (
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); submit(link) }}>
          <input id="calendar-link" type="password" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://calendar.google.com/…/basic.ics"
            aria-label="Calendar Link" className="min-w-0 flex-1 rounded-lg border border-line bg-canvas px-3 py-2 text-sm outline-none focus:border-primary" />
          <button type="submit" disabled={!link.trim() || saving}
            className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-on-primary transition hover:opacity-95 disabled:opacity-40">
            {saving ? 'Connecting…' : 'Connect'}
          </button>
        </form>
      )}
      {error && <p role="alert" className="text-[13px] text-rec-ink">{error}</p>}
      <p className="text-xs text-faint">The link is private: anyone who has it can read your calendar. Upshot stores it encrypted in your system keyring.</p>
    </section>
  )
}
