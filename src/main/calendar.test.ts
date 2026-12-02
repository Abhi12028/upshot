import assert from 'node:assert/strict'
import { parseCalendar } from './calendar-parse.ts'

// Monday 1 Dec 2026, 09:00 in Kolkata (03:30 UTC)
const now = Date.UTC(2026, 11, 1, 3, 30)
const ics = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:standup
DTSTART;TZID=Asia/Kolkata:20261116T100000
DTEND;TZID=Asia/Kolkata:20261116T101500
RRULE:FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR
EXDATE;TZID=Asia/Kolkata:20261203T100000
SUMMARY:Weekly stand-up
ATTENDEE;CN=Ravi Kumar:mailto:ravi@example.com
ATTENDEE:mailto:sara.m@example.com
LOCATION:https://meet.google.com/abc-defg-hij
END:VEVENT
BEGIN:VEVENT
UID:standup
RECURRENCE-ID;TZID=Asia/Kolkata:20261202T100000
DTSTART;TZID=Asia/Kolkata:20261202T113000
DTEND;TZID=Asia/Kolkata:20261202T114500
SUMMARY:Stand-up (moved)
END:VEVENT
BEGIN:VEVENT
UID:holiday
DTSTART;VALUE=DATE:20261202
DTEND;VALUE=DATE:20261203
SUMMARY:Office closed
END:VEVENT
BEGIN:VEVENT
UID:cancelled
STATUS:CANCELLED
DTSTART:20261201T090000Z
DTEND:20261201T093000Z
SUMMARY:Cancelled sync
END:VEVENT
BEGIN:VEVENT
UID:pricing
DTSTART:20261201T053000Z
DTEND:20261201T063000Z
SUMMARY:Pricing review
DESCRIPTION:Join https://us02web.zoom.us/j/123
END:VEVENT
END:VCALENDAR`

const evs = parseCalendar(ics, now)
const at = (e: { start: number }) => new Date(e.start).toISOString().slice(0, 16)

// all-day and cancelled events are left out; the stand-up repeats on weekdays inside the 7-day window
assert.ok(!evs.some((e) => e.title === 'Office closed' || e.title === 'Cancelled sync'))
const standups = evs.filter((e) => e.title.startsWith('Stand-up') || e.title === 'Weekly stand-up')
// Tue 1, Wed 2 (moved), Thu 3 (excluded), Fri 4, Mon 7; Tue 8 starts 04:30 UTC, just past the window's end (8 Dec 03:30)
assert.deepEqual(standups.map(at), ['2026-12-01T04:30', '2026-12-02T06:00', '2026-12-04T04:30', '2026-12-07T04:30'])
assert.equal(standups[1].title, 'Stand-up (moved)', 'RECURRENCE-ID override applied')

// invitee names: CN when given, else the email's name part; call platform from location/description
const first = standups[0]
assert.deepEqual(first.attendees, ['Ravi Kumar', 'sara.m'])
assert.equal(first.platform, 'Google Meet')
assert.equal(evs.find((e) => e.title === 'Pricing review')?.platform, 'Zoom')

// sorted by start time
assert.deepEqual(evs.map((e) => e.start), [...evs.map((e) => e.start)].sort((a, b) => a - b))
console.log('calendar: all checks passed')
