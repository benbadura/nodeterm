/**
 * End-of-day summaries (pane menu → "Generate summary").
 *
 * The renderer gathers what each agent session did — its transcript when the agent's reader can
 * give one, else the terminal's captured output — and asks the configured AI agent (the same
 * read-only, BYO-CLI spawn AI naming uses, core/session-summary.ts) for a short markdown summary.
 * Each summary lands in a sticky note roped to its terminal, and a separate card holds the
 * whole-project summary built from the per-session ones.
 *
 * Everything here is pure so the shaping rules test without a renderer. The two input types cross
 * IPC, so core re-validates them with the `normalize*` functions below rather than trusting a type.
 */
import type { ChatMessage } from './types'

/** The `summaryFor` value of the whole-project summary card. */
export const PROJECT_SUMMARY_KEY = 'project'

/** The most content one session sends to the summarizer (characters, newest kept). */
export const SUMMARY_CONTENT_MAX = 40_000
/** The most of one session summary the project summary is fed (characters). */
export const SUMMARY_SECTION_MAX = 4_000
/** At most this many sessions feed one project summary. */
export const PROJECT_SUMMARY_SESSIONS_MAX = 40
/** Transcript messages older than this are left out when newer ones exist ("today's" work). */
export const SUMMARY_WINDOW_MS = 24 * 60 * 60 * 1000

export interface SessionSummaryInput {
  /** The node's title, shown to the model for context. */
  title: string
  /** The agent the session runs (display context only). */
  agentId?: string
  /** Where `content` came from: the session's own transcript, or the terminal's screen/history. */
  source: 'transcript' | 'output'
  content: string
}

export interface ProjectSummaryInput {
  projectName: string
  sessions: { title: string; summary: string }[]
}

const oneLine = (s: string, max: number): string =>
  s.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)

/** Keep the newest `max` characters, cut at a line boundary when one is close. */
export function tailChars(text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.slice(text.length - max)
  const nl = cut.indexOf('\n')
  return nl >= 0 && nl < 400 ? cut.slice(nl + 1) : cut
}

/**
 * A transcript as plain text for the summarizer: user prompts, assistant text and one line per
 * tool call. Thinking, images and tool bodies are left out (they are long and say little a summary
 * needs). Messages older than `windowMs` before `now` are dropped when the read holds any newer
 * one — the point is today's work; a session whose messages carry no time keeps everything.
 */
export function chatMessagesToSummaryText(
  messages: readonly ChatMessage[],
  opts: { now?: number; windowMs?: number; maxChars?: number } = {}
): string {
  const now = opts.now ?? Date.now()
  const windowMs = opts.windowMs ?? SUMMARY_WINDOW_MS
  const recent = messages.filter((m) => typeof m.at === 'number' && m.at >= now - windowMs)
  const pick = recent.length ? recent : messages
  const lines: string[] = []
  for (const m of pick) {
    const texts: string[] = []
    for (const p of m.parts) {
      if (p.kind === 'text' && p.text.trim()) texts.push(p.text.trim())
      else if (p.kind === 'tool') {
        const arg = oneLine(p.arg ?? '', 160)
        const result = p.result ? ` → ${oneLine(p.result, 160)}` : ''
        texts.push(`[tool ${oneLine(p.name, 40)}${arg ? `: ${arg}` : ''}${result}]`)
      } else if (p.kind === 'teammate' && p.text) texts.push(`[teammate ${oneLine(p.from, 40)}] ${p.text.trim()}`)
      else if (p.kind === 'interrupt') texts.push('[interrupted by user]')
    }
    if (!texts.length) continue
    lines.push(`${m.role === 'user' ? 'USER' : 'AGENT'}: ${texts.join('\n')}`)
  }
  return tailChars(lines.join('\n\n'), opts.maxChars ?? SUMMARY_CONTENT_MAX)
}

/** Re-validate a session request that crossed IPC. */
export function normalizeSessionSummaryInput(raw: unknown): SessionSummaryInput | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  if (typeof o.content !== 'string' || !o.content.trim()) return null
  if (o.source !== 'transcript' && o.source !== 'output') return null
  return {
    title: typeof o.title === 'string' ? oneLine(o.title, 120) : '',
    ...(typeof o.agentId === 'string' && o.agentId ? { agentId: oneLine(o.agentId, 60) } : {}),
    source: o.source,
    content: tailChars(o.content, SUMMARY_CONTENT_MAX)
  }
}

/** Re-validate a project request that crossed IPC. */
export function normalizeProjectSummaryInput(raw: unknown): ProjectSummaryInput | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  if (!Array.isArray(o.sessions)) return null
  const sessions = o.sessions
    .filter((s): s is { title: unknown; summary: string } =>
      !!s && typeof s === 'object' && typeof (s as { summary?: unknown }).summary === 'string')
    .map((s) => ({
      title: typeof s.title === 'string' ? oneLine(s.title, 120) : '',
      summary: s.summary.trim().slice(0, SUMMARY_SECTION_MAX)
    }))
    .filter((s) => s.summary)
    .slice(0, PROJECT_SUMMARY_SESSIONS_MAX)
  if (!sessions.length) return null
  return { projectName: typeof o.projectName === 'string' ? oneLine(o.projectName, 120) : '', sessions }
}

/** The local date as YYYY-MM-DD (the note's heading). */
export function summaryDate(now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`
}

/** The text a summary note holds: a dated heading over the model's markdown. */
export function summaryNoteText(heading: string, markdown: string, now: Date = new Date()): string {
  return `### ${heading} · ${summaryDate(now)}\n\n${markdown.trim()}\n`
}
