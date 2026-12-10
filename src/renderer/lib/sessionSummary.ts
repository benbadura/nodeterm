/**
 * "Generate summary" (pane menu, ⌘K): an end-of-day summary of every agent session on the canvas,
 * each pinned to its terminal as a sticky note joined by a rope, plus one card with the summary of
 * the whole project. The decisions live here (which nodes, what to read, where a note goes,
 * update-or-create); Canvas only wires the effects. See @shared/session-summary for the shaping
 * and core/session-summary.ts for the prompts.
 */
import type { BridgeLink, ChatApi, GitResult, NodeTerminalApi } from '@shared/types'
import { canChat, capabilityAgentId, createdAgentId, type AgentId } from '@shared/agents/config'
import {
  chatMessagesToSummaryText,
  PROJECT_SUMMARY_KEY,
  SUMMARY_CONTENT_MAX,
  tailChars,
  type SessionSummaryInput
} from '@shared/session-summary'
import { transcriptSessionFor } from './transcriptSession'
import type { CanvasNode } from '../state/workspace'

/** Note sizes (layout px). */
export const SESSION_SUMMARY_SIZE = { width: 420, height: 380 }
export const PROJECT_SUMMARY_SIZE = { width: 560, height: 520 }
/** Gap between a terminal and its summary note. */
export const SUMMARY_GAP = 40
export const SESSION_SUMMARY_COLOR = '#6ac4dc'
export const PROJECT_SUMMARY_COLOR = '#32d74b'
/** A transcript window this large is plenty for one day's summary (the tail is kept). */
const TRANSCRIPT_READ_BYTES = 1_500_000

/** What one agent session needs to be summarized. */
export interface SummaryTarget {
  id: string
  title: string
  agentId: AgentId
  accountId?: string
  /** The transcript session to read, when the agent's reader can give one. */
  sessionId?: string
  transcriptCwd?: string
  /** Local cwd for the summarizer spawn ('' for an SSH node: its folder is on the host). */
  spawnCwd: string
}

interface StatusLike {
  agentId?: string
  sessionId?: string
}

/**
 * Every agent session on the canvas: terminal nodes whose agent is known — the one nodeterm
 * launched, else the one a hook observed (a `claude` typed by hand into a plain terminal).
 * Ephemeral cards are not terminals, so they never appear.
 */
export function summaryTargets(
  nodes: readonly CanvasNode[],
  statusById: Readonly<Record<string, StatusLike | undefined>>
): SummaryTarget[] {
  const out: SummaryTarget[] = []
  for (const n of nodes) {
    if (n.type !== 'terminal') continue
    const st = statusById[n.id]
    const created = createdAgentId(n.data)
    const agentId = (created ?? st?.agentId) as AgentId | undefined
    if (!agentId) continue
    // The persisted launch id belongs to the CREATED agent (transcriptSession.ts): never hand it to
    // a reader picked by an observed agent.
    const session = transcriptSessionFor({
      live: st?.sessionId,
      persisted: created ? n.data.agentSessionId : undefined,
      cwd: n.data.cwd
    })
    const remote = !!(n.data.ssh || n.data.sshRemoteTmux)
    out.push({
      id: n.id,
      title: typeof n.data.title === 'string' ? n.data.title : '',
      agentId,
      ...(n.data.accountId ? { accountId: n.data.accountId } : {}),
      ...(session.sessionId && canChat(capabilityAgentId(agentId))
        ? { sessionId: session.sessionId, transcriptCwd: session.cwd }
        : {}),
      spawnCwd: remote ? '' : n.data.cwd ?? ''
    })
  }
  return out
}

/**
 * What to summarize for one session: its transcript (the whole conversation, not just the screen
 * — a fullscreen agent TUI keeps no history in tmux), else the terminal's full captured output.
 * `null` = nothing to summarize.
 */
export async function readSummaryInput(
  t: SummaryTarget,
  io: { chat: Pick<ChatApi, 'readTranscript'>; pty: Pick<NodeTerminalApi['pty'], 'capture'> },
  now = Date.now()
): Promise<SessionSummaryInput | null> {
  if (t.sessionId) {
    try {
      const r = await io.chat.readTranscript(t.sessionId, t.transcriptCwd, t.accountId, t.id, t.agentId, {
        maxBytes: TRANSCRIPT_READ_BYTES
      })
      if (r.found) {
        const text = chatMessagesToSummaryText(r.messages, { now })
        if (text.trim()) return { title: t.title, agentId: t.agentId, source: 'transcript', content: text }
      }
    } catch {
      // Fall through to the terminal output: a transcript we could not read is not "nothing".
    }
  }
  const raw = await io.pty.capture(t.id, true).catch(() => '')
  const output = raw.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim()
  if (!output) return null
  return { title: t.title, agentId: t.agentId, source: 'output', content: tailChars(output, SUMMARY_CONTENT_MAX) }
}

/** The summary note already holding `summaryFor`, if any. */
export function findSummaryNote(nodes: readonly CanvasNode[], summaryFor: string): CanvasNode | undefined {
  return nodes.find((n) => n.type === 'sticky' && n.data.summaryFor === summaryFor)
}

const sizeOf = (n: CanvasNode): { width: number; height: number } => ({
  width: n.measured?.width ?? (typeof n.width === 'number' ? n.width : 600),
  height: n.measured?.height ?? (typeof n.height === 'number' ? n.height : 400)
})

/** A session note's place: right of its terminal, top-aligned, in the terminal's own frame. */
export function sessionNotePlacement(term: CanvasNode): { topLeft: { x: number; y: number }; parentId?: string } {
  const { width } = sizeOf(term)
  return {
    topLeft: { x: term.position.x + width + SUMMARY_GAP, y: term.position.y },
    ...(term.parentId ? { parentId: term.parentId } : {})
  }
}

/**
 * The project card's place: above the top-level content, left-aligned with it, so it never sits
 * on a node. Root space. An empty canvas gets the origin.
 */
export function projectNotePlacement(nodes: readonly CanvasNode[]): { x: number; y: number } {
  const top = nodes.filter((n) => !n.parentId && n.data.summaryFor !== PROJECT_SUMMARY_KEY)
  if (!top.length) return { x: 0, y: 0 }
  const minX = Math.min(...top.map((n) => n.position.x))
  const minY = Math.min(...top.map((n) => n.position.y))
  return { x: minX, y: minY - PROJECT_SUMMARY_SIZE.height - SUMMARY_GAP * 2 }
}

/** The rope pinning a session note to its terminal. An "opened by" rope, so Tidy canvas keeps the
 *  note beside its terminal (lib/teamProgress counts only terminals as stations, so it is not one). */
export const summaryRopeId = (terminalId: string, noteId: string): string => `ctrl-${terminalId}-${noteId}`

/** The note link (sticky → terminal, `planBridges`' id and direction) that makes a session note
 *  context its terminal's agent can read with get-linked-context. Drawn under the rope. */
export const summaryNoteLink = (noteId: string, terminalId: string): BridgeLink => ({
  id: `bridge-${noteId}-${terminalId}`,
  source: noteId,
  target: terminalId
})

export interface SummaryProgress {
  total: number
  completed: number
  written: number
  skipped: number
  failed: number
  errors: string[]
  /** Session summaries that succeeded, in canvas order — the project summary's input. */
  summaries: { title: string; summary: string }[]
  /** The run ended early because a write could not happen (the canvas changed project). */
  stopped: boolean
}

/** Summarize every target with bounded concurrency; `write` places each successful summary. */
export async function summarizeSessions(
  targets: readonly SummaryTarget[],
  io: {
    read(t: SummaryTarget): Promise<SessionSummaryInput | null>
    generate(input: SessionSummaryInput, t: SummaryTarget): Promise<GitResult>
    /** Returns false when the write could not happen (the canvas moved on) — the run stops. */
    write(t: SummaryTarget, markdown: string): boolean
    progress?(p: SummaryProgress): void
  }
): Promise<SummaryProgress> {
  const p: SummaryProgress = { total: targets.length, completed: 0, written: 0, skipped: 0, failed: 0, errors: [], summaries: [], stopped: false }
  const results: ({ title: string; summary: string } | undefined)[] = new Array(targets.length)
  const report = () => io.progress?.({ ...p, errors: [...p.errors], summaries: [...p.summaries] })
  let next = 0
  let stopped = false
  const worker = async () => {
    while (!stopped && next < targets.length) {
      const i = next++
      const t = targets[i]
      try {
        const input = await io.read(t)
        if (!input) {
          p.skipped++
          continue
        }
        const r = await io.generate(input, t)
        if (!r.ok) {
          p.failed++
          if (p.errors.length < 3) p.errors.push(`${t.title || t.id}: ${r.message}`)
          continue
        }
        if (!io.write(t, r.message)) {
          stopped = true
          p.stopped = true
          continue
        }
        p.written++
        results[i] = { title: t.title, summary: r.message }
      } catch (e) {
        p.failed++
        if (p.errors.length < 3) p.errors.push(`${t.title || t.id}: ${e instanceof Error ? e.message : String(e)}`)
      } finally {
        p.completed++
        report()
      }
    }
  }
  report()
  await Promise.all([worker(), worker()])
  p.summaries = results.filter((r): r is { title: string; summary: string } => !!r)
  return p
}

export function summaryResultText(p: SummaryProgress, project: 'written' | 'failed' | 'skipped'): string {
  const stopped = p.stopped
  const head = stopped
    ? 'Summary stopped: the canvas changed project.'
    : `Summary: ${p.written} session note${p.written === 1 ? '' : 's'}${project === 'written' ? ' + project card' : ''}`
  const rest = [
    p.skipped ? `${p.skipped} with nothing to summarize` : '',
    p.failed ? `${p.failed} failed` : '',
    project === 'failed' ? 'project card failed' : ''
  ].filter(Boolean)
  const tail = rest.length ? ` (${rest.join(', ')})` : ''
  return `${head}${stopped ? '' : '.'}${tail}${p.errors.length ? ` ${p.errors.join('; ')}` : ''}`
}
