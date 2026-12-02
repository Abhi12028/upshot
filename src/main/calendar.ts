import { parseCalendar } from './calendar-parse'
import { getSecret } from './secrets'
import type { CalEvent, CalState } from '../shared/types'

/**
 * Calendar from the private iCal link Google Calendar / Outlook offer, polled every 5 minutes.
 * No OAuth app to register; the trade-off is that Google refreshes that feed on its own schedule.
 */
// ponytail: iCal link instead of Google sign-in; switch to OAuth if late-added invites become a real problem

let state: CalState = { connected: false, events: [] }
let notify: (s: CalState) => void = () => {}
export const onUpdate = (fn: typeof notify) => { notify = fn }
export const get = () => state

export async function refresh(): Promise<CalState> {
  const url = getSecret('calendar')
  if (!url) return publish({ connected: false, events: [] })
  try {
    const res = await fetch(url.replace(/^webcal:/i, 'https:'), { signal: AbortSignal.timeout(20_000) })
    if (!res.ok) throw new Error(`The calendar link returned ${res.status}. Copy the secret iCal address again.`)
    const events = parseCalendar(await res.text(), Date.now())
    return publish({ connected: true, events, fetchedAt: Date.now() })
  } catch (e) {
    return publish({ ...state, connected: true, error: (e as Error).message.includes('calendar link') ? (e as Error).message
      : 'Couldn\'t read the calendar. Check the link in Settings and your internet connection.' })
  }
}

function publish(s: CalState) {
  state = s
  notify(s)
  return s
}

/** The event happening now (or starting within 10 minutes), for naming a new recording. */
export function current(at = Date.now()): CalEvent | undefined {
  return state.events.find((e) => e.start - 10 * 60_000 <= at && at < e.end)
}

let timer: NodeJS.Timeout | undefined
export function start() {
  clearInterval(timer)
  refresh()
  timer = setInterval(refresh, 5 * 60_000)
}
