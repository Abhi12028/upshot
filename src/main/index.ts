import { app, BrowserWindow, ipcMain, Menu, nativeTheme, Notification, protocol } from 'electron'
import { execFile } from 'node:child_process'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import * as ai from './ai'
import * as calendar from './calendar'
import * as detect from './detect'
import { search } from './search'
import * as meetings from './meetings'
import * as secrets from './secrets'
import { Recorder } from './recorder'
import * as speech from './speech'
import * as transcripts from './transcripts'

// ponytail: the app was renamed NotesTaker -> Upshot; keep reading the old folder so existing meetings and the saved key stay put
if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', join(app.getPath('appData'), 'NotesTaker')) // tests pass their own profile

protocol.registerSchemesAsPrivileged([
  { scheme: 'nt', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } }
])

let win: BrowserWindow | null = null
let recorder: Recorder | null = null
let live: ReturnType<typeof transcripts.startLive> | null = null
let detector: ReturnType<typeof detect.start> | null = null
let dark = false

/** Electron only learns the desktop's dark-mode setting ~0.5 s after launch on Linux, which paints a
 *  light first frame. Asking the XDG portal directly takes ~20 ms. 1 = prefers dark. */
function portalPrefersDark(): Promise<boolean | null> {
  return new Promise((resolve) =>
    execFile('gdbus', ['call', '--session', '--dest', 'org.freedesktop.portal.Desktop',
      '--object-path', '/org/freedesktop/portal/desktop', '--method', 'org.freedesktop.portal.Settings.Read',
      'org.freedesktop.appearance', 'color-scheme'], { timeout: 500 },
      (err, out) => resolve(err ? null : /uint32 1\b/.test(out))))
}

/** Serves nt://audio/<id> with byte ranges, so the player can seek instantly. */
function serveAudio(url: string, range: string | null): Response {
  const id = new URL(url).pathname.slice(1)
  const path = meetings.validId(id) ? join(meetings.dir(id), 'mixed.wav') : ''
  if (!path || !existsSync(path)) return new Response('Not found', { status: 404 })
  const size = statSync(path).size
  const m = range ? /bytes=(\d*)-(\d*)/.exec(range) : null
  const start = m ? (m[1] ? +m[1] : Math.max(0, size - +m[2])) : 0
  const end = m && m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1
  const body = Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream
  const headers: Record<string, string> = {
    'Content-Type': 'audio/wav', 'Accept-Ranges': 'bytes', 'Content-Length': String(end - start + 1)
  }
  if (m) headers['Content-Range'] = `bytes ${start}-${end}/${size}`
  return new Response(body, { status: m ? 206 : 200, headers })
}

async function stopRecording() {
  if (!recorder) return null
  const r = recorder, l = live
  recorder = live = null
  detector?.reset()
  await r.stop()
  const m = meetings.finish(r.id)
  l?.finish() // transcript catches up, then the accuracy pass runs in the background
  return m
}

function createWindow() {
  win = new BrowserWindow({
    width: 1180, height: 760, minWidth: 820, minHeight: 520,
    title: 'Upshot',
    icon: join(__dirname, '../../resources/icon.png'),
    show: false, // shown on ready-to-show: no white flash on launch
    autoHideMenuBar: true,
    backgroundColor: dark ? '#14160F' : '#F7F5EE',
    webPreferences: { preload: join(__dirname, '../preload/index.js') }
  })
  win.once('ready-to-show', () => win?.show())
  const theme = () => (dark ? 'dark' : 'light')
  const onTheme = () => { dark = nativeTheme.shouldUseDarkColors; win?.webContents.send('theme', theme()) }
  nativeTheme.on('updated', onTheme)
  win.on('closed', () => nativeTheme.off('updated', onTheme))
  win.on('closed', () => (win = null))
  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(`${process.env.ELECTRON_RENDERER_URL}?theme=${theme()}`)
    win.webContents.on('console-message', (e) => console.log('[renderer]', e.message))
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'), { query: { theme: theme() } })
  }
}

ipcMain.handle('meetings:list', () => meetings.list())

ipcMain.handle('meetings:update', (_e, id: unknown, patch: { title?: unknown; notes?: unknown }) => {
  if (!meetings.validId(id)) throw new Error('Unknown meeting')
  const clean: { title?: string; notes?: string } = {}
  if (typeof patch?.title === 'string') clean.title = patch.title.slice(0, 200)
  if (typeof patch?.notes === 'string') clean.notes = patch.notes
  return meetings.update(id, clean)
})

ipcMain.handle('rec:start', async () => {
  if (recorder) throw new Error('A meeting is already being recorded.')
  speech.warm('parakeet') // load the live model while PipeWire starts, so the first line isn't late
  detector?.reset()
  let m = meetings.create()
  const ev = calendar.current() // recording during a calendar event: take its name and invitees
  if (ev) m = meetings.update(m.id, { title: ev.title, attendees: ev.attendees }) ?? m
  const l = transcripts.startLive(m.id)
  const r = new Recorder(m.id, meetings.dir(m.id),
    (lv) => win?.webContents.send('rec:levels', lv),
    (msg) => win?.webContents.send('rec:problem', msg),
    (track, clip) => l.clip(track, clip))
  try {
    await r.start()
  } catch (e) {
    meetings.remove(m.id)
    throw e
  }
  recorder = r
  live = l
  return m
})

ipcMain.handle('rec:stop', () => stopRecording())

ipcMain.handle('tx:get', (_e, id: unknown) => {
  if (!meetings.validId(id)) throw new Error('Unknown meeting')
  return transcripts.get(id)
})
const TEMPLATES = ['general', 'one_on_one', 'sales', 'standup'] as const
ipcMain.handle('ai:get', (_e, id: unknown) => {
  if (!meetings.validId(id)) throw new Error('Unknown meeting')
  return ai.get(id)
})
ipcMain.handle('ai:generate', (_e, id: unknown, template: unknown) => {
  if (!meetings.validId(id)) throw new Error('Unknown meeting')
  ai.generate(id, TEMPLATES.find((t) => t === template))
})
ipcMain.handle('ai:done', (_e, id: unknown, index: unknown, done: unknown) => {
  if (!meetings.validId(id) || typeof index !== 'number' || typeof done !== 'boolean') throw new Error('Bad request')
  ai.setDone(id, index, done)
})
ipcMain.handle('settings:get', () => {
  const k = secrets.apiKey()
  return { hasKey: !!k, keySource: k?.source ?? null, keyring: secrets.keyring() }
})
ipcMain.handle('settings:key', (_e, key: unknown) => {
  if (key !== null && (typeof key !== 'string' || !/^sk-ant-[\w-]{20,}$/.test(key.trim())))
    throw new Error('That doesn\'t look like a Claude API key. Keys start with "sk-ant-".')
  secrets.setApiKey(key === null ? null : key.trim())
})

ipcMain.handle('cal:get', () => calendar.get())
ipcMain.handle('cal:link', async (_e, link: unknown) => {
  // https/webcal, or plain http only for a calendar server on this machine
  if (link !== null && (typeof link !== 'string' || !/^((https|webcal):\/\/|http:\/\/(localhost|127\.0\.0\.1)[:/])\S+$/i.test(link.trim())))
    throw new Error('Paste the calendar\'s secret address in iCal format. It starts with https:// and usually ends in .ics.')
  secrets.setSecret('calendar', link === null ? null : link.trim())
  return calendar.refresh()
})
ipcMain.handle('search', (_e, q: unknown) => (typeof q === 'string' ? search(q.slice(0, 200)) : []))
ipcMain.handle('detect:dismiss', () => detector?.dismiss())

ipcMain.handle('tx:transcribe', (_e, id: unknown) => {
  if (!meetings.validId(id)) throw new Error('Unknown meeting')
  transcripts.transcribeRecording(id)
})

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) app.quit()
app.on('second-instance', () => {
  if (win?.isMinimized()) win.restore()
  win?.focus()
})

app.whenReady().then(async () => {
  dark = (await portalPrefersDark()) ?? nativeTheme.shouldUseDarkColors
  Menu.setApplicationMenu(null)
  protocol.handle('nt', (req) => serveAudio(req.url, req.headers.get('range')))
  transcripts.onUpdate((id, state) => win?.webContents.send('tx:update', id, state))
  ai.onUpdate((id, state) => win?.webContents.send('ai:update', id, state))
  // write AI notes as soon as a transcript is usable, if Claude is connected and none exist yet
  transcripts.onFinished((id) => { if (secrets.apiKey() && !ai.get(id).notes) ai.generate(id) })
  calendar.onUpdate((s) => win?.webContents.send('cal:update', s))
  const interrupted = meetings.recoverInterrupted()
  createWindow()
  transcripts.resume(interrupted)
  calendar.start()
  detector = detect.start({
    recording: () => !!recorder,
    emit: (e) => {
      const ev = e.kind === 'started' ? calendar.current() : undefined
      win?.webContents.send('detect', ev ? { ...e, event: ev.title } : e)
      if (e.kind === 'clear') return
      // a desktop notification too, since the window is usually behind the call; clicking it acts
      const n = new Notification(e.kind === 'started'
        ? { title: ev ? `${ev.title} has started` : `${e.app} is using your microphone`, body: 'Click to take notes with Upshot.' }
        : { title: 'Did the call end?', body: `${e.app} stopped using the microphone a minute ago. Click to stop recording.` })
      n.on('click', () => {
        if (win?.isMinimized()) win.restore()
        win?.show()
        win?.focus()
        win?.webContents.send('command', e.kind === 'started' ? 'start' : 'stop')
      })
      n.show()
    }
  })
})

// Never lose a recording on quit: finalise the files first, then exit.
let finalising = false
app.on('before-quit', (e) => {
  if (!recorder || finalising) return
  e.preventDefault()
  finalising = true
  stopRecording().finally(() => app.quit())
})
app.on('window-all-closed', () => app.quit())
app.on('will-quit', () => speech.shutdown()) // never leave a whisper-server running
