import * as ai from './ai'
import * as meetings from './meetings'
import * as transcripts from './transcripts'
import type { SearchHit } from '../shared/types'

/**
 * Search across titles, your notes, AI notes and transcripts. Reads the files on each query: an hour
 * of meeting is ~60 KB of text, so even hundreds of meetings scan in milliseconds.
 */
// ponytail: linear scan per query; an SQLite FTS index is the upgrade if it ever reaches thousands of hours

const PER_MEETING = 4
const LIMIT = 40

function snippet(text: string, at: number, len: number) {
  const from = Math.max(0, at - 60), to = Math.min(text.length, at + len + 90)
  return (from > 0 ? '…' : '') + text.slice(from, to).replace(/\s+/g, ' ').trim() + (to < text.length ? '…' : '')
}

export function search(query: string): SearchHit[] {
  const terms = query.toLowerCase().split(/\s+/).filter((t) => t.length > 1)
  if (!terms.length) return []
  const find = (text: string) => {
    const low = text.toLowerCase()
    if (!terms.every((t) => low.includes(t))) return -1
    const phrase = low.indexOf(query.toLowerCase().trim())
    return phrase >= 0 ? phrase : low.indexOf(terms[0])
  }
  const hits: SearchHit[] = []
  for (const m of meetings.list()) {
    const base = { meetingId: m.id, title: m.title.trim() || 'Untitled meeting', startedAt: m.startedAt }
    const mine: SearchHit[] = []
    const add = (source: SearchHit['source'], text: string, atMs?: number) => {
      const i = find(text)
      if (i >= 0 && mine.length < PER_MEETING) mine.push({ ...base, source, snippet: snippet(text, i, query.length), atMs })
    }
    add('title', base.title)
    const n = ai.get(m.id).notes
    if (n) add('ai', [n.overview, ...n.sections.flatMap((s) => [s.heading, ...s.points.map((p) => p.text)]), ...n.actionItems.map((a) => a.task)].join(' · '))
    for (const line of m.notes.split('\n')) add('notes', line)
    for (const l of transcripts.get(m.id).transcript?.lines ?? []) add('transcript', l.text, l.startMs)
    hits.push(...mine)
    if (hits.length >= LIMIT) break
  }
  return hits.slice(0, LIMIT)
}
