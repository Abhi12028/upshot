import { execFile } from 'node:child_process'
import type { DetectEvent } from '../shared/types'

/**
 * Meeting detection: every few seconds, ask PipeWire which apps have the microphone open.
 * A call app opening it while we're not recording -> offer to start. The call app letting go
 * of it for a minute while we are recording -> suggest stopping. It only ever asks.
 */
// Program names as PipeWire reports them (application.process.binary), lower-cased.
const CALL_APPS: Record<string, string> = {
  chrome: 'Google Chrome', 'google-chrome': 'Google Chrome', chromium: 'Chromium', 'chromium-browser': 'Chromium',
  brave: 'Brave', 'brave-browser': 'Brave', msedge: 'Microsoft Edge', 'microsoft-edge': 'Microsoft Edge',
  firefox: 'Firefox', 'firefox-bin': 'Firefox', 'firefox-esr': 'Firefox', vivaldi: 'Vivaldi', opera: 'Opera',
  zoom: 'Zoom', 'zoom.real': 'Zoom', teams: 'Microsoft Teams', 'teams-for-linux': 'Microsoft Teams',
  slack: 'Slack', discord: 'Discord', skypeforlinux: 'Skype', webex: 'Webex', element: 'Element', signal: 'Signal'
}
const POLL_MS = 4000
const ENDED_AFTER_MS = 60_000


function micApps(): Promise<string[]> {
  return new Promise((resolve) => execFile('pw-dump', { maxBuffer: 32 << 20, timeout: 3000 }, (err, out) => {
    if (err) return resolve([])
    try {
      const apps = new Set<string>()
      for (const o of JSON.parse(out)) {
        const p = o?.info?.props
        if (p?.['media.class'] !== 'Stream/Input/Audio') continue
        const bin = String(p['application.process.binary'] ?? '').toLowerCase()
        const name = CALL_APPS[bin] ?? CALL_APPS[String(p['application.name'] ?? '').toLowerCase()]
        if (name) apps.add(name)
      }
      resolve([...apps])
    } catch { resolve([]) }
  }))
}

export function start(opts: { recording: () => boolean; emit: (e: DetectEvent) => void }) {
  let active: string[] = []
  let dismissed = false // "Not this time": quiet until the call app lets go of the mic
  let offered = false
  let goneSince = 0
  let endedSent = false

  const tick = async () => {
    const now = await micApps()
    const rec = opts.recording()
    if (now.length) {
      goneSince = 0
      endedSent = false
      if (!rec && !dismissed && !offered) { offered = true; opts.emit({ kind: 'started', app: now[0] }) }
      if (rec && offered) { offered = false; opts.emit({ kind: 'clear' }) }
    } else {
      if (offered) { offered = false; opts.emit({ kind: 'clear' }) } // call ended before they answered
      dismissed = false
      if (rec && active.length) goneSince ||= Date.now()
      if (rec && goneSince && !endedSent && Date.now() - goneSince > ENDED_AFTER_MS) {
        endedSent = true
        opts.emit({ kind: 'ended', app: active[0] ?? 'The call app' })
      }
    }
    if (now.length) active = now
    else if (!rec) active = []
  }
  const timer = setInterval(tick, POLL_MS)
  return {
    dismiss() { dismissed = true; offered = false },
    /** recording started or stopped: drop any pending offer/suggestion */
    reset() { offered = false; goneSince = 0; endedSent = false },
    stop() { clearInterval(timer) }
  }
}
