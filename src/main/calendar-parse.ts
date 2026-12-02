import * as ical from 'node-ical'
import type { CalEvent } from '../shared/types'

const text = (v: unknown): string =>
  typeof v === 'string' ? v : v && typeof v === 'object' && 'val' in v ? String((v as { val: unknown }).val) : ''

function person(a: unknown): string {
  const cn = a && typeof a === 'object' && 'params' in a ? (a as { params?: { CN?: string } }).params?.CN : undefined
  const email = text(a).replace(/^mailto:/i, '')
  return (cn || email.split('@')[0] || '').replace(/^"|"$/g, '').trim()
}

function platform(...fields: string[]): string | undefined {
  const s = fields.join(' ')
  if (/meet\.google\.com/i.test(s)) return 'Google Meet'
  if (/zoom\.us/i.test(s)) return 'Zoom'
  if (/teams\.(microsoft|live)\.com/i.test(s)) return 'Microsoft Teams'
  if (/webex\.com/i.test(s)) return 'Webex'
  return undefined
}

/** Timed events from 12 h ago to 7 days ahead, repeating events expanded (exceptions and time zones included). */
export function parseCalendar(ics: string, now: number): CalEvent[] {
  const data = ical.sync.parseICS(ics)
  const from = new Date(now - 12 * 3600_000), to = new Date(now + 7 * 86400_000)
  const events: CalEvent[] = []
  for (const e of Object.values(data)) {
    if (!e || e.type !== 'VEVENT' || e.status === 'CANCELLED') continue
    for (const inst of ical.expandRecurringEvent(e, { from, to, expandOngoing: true })) {
      if (inst.isFullDay) continue
      const ev = inst.event
      const attendees = [ev.attendee ?? []].flat().map(person).filter(Boolean)
      events.push({
        id: `${ev.uid}-${inst.start.getTime()}`,
        title: text(inst.summary).trim() || 'Untitled event',
        start: inst.start.getTime(),
        end: inst.end.getTime(),
        attendees: [...new Set(attendees)].slice(0, 20),
        platform: platform(text(ev.location), text(ev.description), text((ev as { url?: unknown }).url))
      })
    }
  }
  return events.sort((a, b) => a.start - b.start)
}
