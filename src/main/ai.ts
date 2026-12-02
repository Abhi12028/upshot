import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import * as meetings from './meetings'
import { apiKey } from './secrets'
import * as transcripts from './transcripts'
import type { AiNotes, AiState, Template } from '../shared/types'

const MODEL = 'claude-opus-5-5'

const Schema = z.object({
  title: z.string().describe('Specific meeting title, 3 to 7 words, no date'),
  overview: z.string().describe('One or two sentences: what the meeting was about and what was decided'),
  sections: z.array(z.object({
    heading: z.string(),
    points: z.array(z.object({
      text: z.string(),
      source: z.enum(['notes', 'transcript']).describe('"notes" if the point comes from the user\'s own notes, "transcript" if it was added from the conversation')
    }))
  })),
  actionItems: z.array(z.object({
    owner: z.string().describe('"You", a name, or "Them" when the other side owns it'),
    task: z.string(),
    due: z.string().describe('Due date or timeframe if one was said, otherwise empty')
  }))
})

const TEMPLATES: Record<Template, string> = {
  general: 'A general meeting. Organise by topic, in the order topics came up.',
  one_on_one: 'A one-to-one. Use sections such as Updates, Blockers, Feedback, and Career or growth where they apply.',
  sales: 'A sales or customer call. Use sections such as Their situation, Needs and pain points, Objections, Pricing and terms, Next steps.',
  standup: 'A stand-up. Group by person where you can tell, with Done, Doing next, and Blocked.'
}

const SYSTEM = `You turn a person's rough meeting notes and the meeting transcript into clean, accurate meeting notes.

The transcript has two speakers: "You" is the person who took the notes (their microphone), "Them" is everyone else on the call (their speakers), which may be several people. Transcripts are machine-made and can contain misheard words; prefer the meaning that fits the context, and never repeat an obvious transcription error.

How to write the notes:
- The user's notes are the skeleton. Every point they wrote must appear, expanded with the specifics from the transcript (numbers, names, dates, decisions). Mark those points source "notes".
- Add the important things the user didn't write down and mark them source "transcript". Skip small talk and filler.
- Never invent facts that are in neither the notes nor the transcript.
- Write short, factual bullets in plain business English. No preamble, no "The meeting discussed".
- Action items: only concrete commitments someone made.`

let notify: (id: string, s: AiState) => void = () => {}
export const onUpdate = (fn: typeof notify) => { notify = fn }

const file = (id: string) => join(meetings.dir(id), 'ai-notes.json')
const working = new Set<string>()

function load(id: string): AiNotes | null {
  try { return JSON.parse(readFileSync(file(id), 'utf8')) } catch { return null }
}
function save(id: string, n: AiNotes) {
  writeFileSync(file(id) + '.tmp', JSON.stringify(n, null, 2))
  renameSync(file(id) + '.tmp', file(id))
}

export const get = (id: string): AiState => ({ phase: working.has(id) ? 'working' : 'idle', notes: load(id) })

const clock = (ms: number) => {
  const s = Math.floor(ms / 1000)
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

function friendly(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return 'Claude rejected the API key. Check it in Settings.'
  if (e instanceof Anthropic.PermissionDeniedError) return 'This API key doesn\'t have access to Claude Opus 5.5.'
  if (e instanceof Anthropic.RateLimitError) return 'Claude is busy or the account hit its rate limit. Try again in a minute.'
  if (e instanceof Anthropic.APIConnectionError) return 'Couldn\'t reach Claude. Check your internet connection and try again.'
  if (e instanceof Anthropic.APIError) {
    // the API's own explanation is the useful part (billing, bad request); show it instead of a bare status code
    const reason = (e.error as { error?: { message?: string } } | undefined)?.error?.message
    if (reason && /credit balance/i.test(reason))
      return 'Your Anthropic account has no API credits. Add credits at console.anthropic.com under Plans & Billing, then click Generate notes again.'
    return reason ? `Claude couldn't write the notes: ${reason}` : `Claude returned an error (${e.status}). Try again.`
  }
  return (e as Error).message
}

export async function generate(id: string, template: Template = load(id)?.template ?? 'general') {
  if (working.has(id)) return
  const key = apiKey()
  if (!key) return notify(id, { phase: 'idle', notes: load(id), message: 'Add your Claude API key in Settings to generate notes.' })
  const m = meetings.list().find((x) => x.id === id)
  const lines = transcripts.get(id).transcript?.lines ?? []
  if (!m || (!lines.length && !m.notes.trim()))
    return notify(id, { phase: 'idle', notes: load(id), message: 'There\'s nothing to summarise yet: no notes and no transcript.' })

  working.add(id)
  notify(id, { phase: 'working', notes: load(id) })
  try {
    const client = new Anthropic({ apiKey: key.key })
    const transcript = lines.map((l) => `[${clock(l.startMs)}] ${l.track === 'you' ? 'You' : 'Them'}: ${l.text}`).join('\n')
    const res = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default', // if Opus 5.5 declines, the API retries on a suitable model inside the same call
      system: SYSTEM,
      output_config: { effort: 'medium', format: betaZodOutputFormat(Schema) },
      messages: [{
        role: 'user',
        content: `Meeting type: ${TEMPLATES[template]}\nMeeting date: ${new Date(m.startedAt).toDateString()}\n` +
          (m.attendees?.length ? `Invited (from the calendar; "Them" is one or more of these people): ${m.attendees.join(', ')}\n` : '') + '\n' +
          `<user_notes>\n${m.notes.trim() || '(no notes taken)'}\n</user_notes>\n\n<transcript>\n${transcript || '(no transcript)'}\n</transcript>`
      }]
    })
    if (res.stop_reason === 'refusal') throw new Error('Claude declined to summarise this meeting.')
    if (res.stop_reason === 'max_tokens' || !res.parsed_output) throw new Error('Claude\'s answer was cut off. Try again.')
    const out = res.parsed_output
    const notes: AiNotes = {
      ...out,
      actionItems: out.actionItems.map((a) => ({ ...a, done: false })),
      template, model: res.model, generatedAt: Date.now()
    }
    save(id, notes)
    if (!m.title.trim()) meetings.update(id, { title: out.title }) // never overwrite a title the user typed
    working.delete(id)
    notify(id, { phase: 'idle', notes })
  } catch (e) {
    working.delete(id)
    notify(id, { phase: 'idle', notes: load(id), message: friendly(e) })
  }
}

export function setDone(id: string, index: number, done: boolean) {
  const n = load(id)
  if (!n?.actionItems[index]) return
  n.actionItems[index].done = done
  save(id, n)
  notify(id, { phase: get(id).phase, notes: n })
}
