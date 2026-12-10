/**
 * End-of-day summaries through the configured AI agent (Settings → Commit messages picks it: the
 * same BYO, read-only CLI spawn AI naming and commit messages use — `runAgent`). Nothing here reads
 * a session: the renderer sends what it read (transcript text or captured output), and both inputs
 * are re-validated because they crossed IPC. See @shared/session-summary.
 */
import type { GitResult, Settings } from '../shared/types'
import {
  normalizeProjectSummaryInput,
  normalizeSessionSummaryInput,
  type ProjectSummaryInput,
  type SessionSummaryInput
} from '../shared/session-summary'
import { runAgent } from './commit-message'

const LANGUAGE_RULE =
  'Write in the same language the user writes in (if unclear, English). Output ONLY the summary markdown: no preamble, no closing remarks, no surrounding code fence.'

/** Exported for tests. */
export function sessionSummaryPrompt(input: SessionSummaryInput): string {
  const what = input.source === 'transcript'
    ? 'Below is the recent conversation of an AI coding agent session'
    : 'Below is the recent terminal output of a session'
  const meta = [
    input.title && `Session title: ${input.title}`,
    input.agentId && `Agent: ${input.agentId}`
  ].filter(Boolean).join('\n')
  return `${what}. It is the end of the working day: summarize what happened in this session so the user can pick it up tomorrow.

Use this structure (omit a section that would be empty):
**Done** — what was finished (bullets)
**In progress** — what is started but not finished, open questions, blockers (bullets)
**Next** — the concrete next steps (bullets)

Be specific (files, features, decisions, failing tests), at most ~10 bullets in total, no filler. ${LANGUAGE_RULE}
${meta ? `\n${meta}\n` : ''}
Session content:
\`\`\`
${input.content}
\`\`\``
}

/** Exported for tests. */
export function projectSummaryPrompt(input: ProjectSummaryInput): string {
  const blocks = input.sessions
    .map((s, i) => `#### Session ${i + 1}${s.title ? `: ${s.title}` : ''}\n${s.summary}`)
    .join('\n\n')
  return `Below are end-of-day summaries of the AI agent sessions of one project${input.projectName ? ` ("${input.projectName}")` : ''}. Write ONE overall summary of the day for the whole project.

Use this structure (omit a section that would be empty):
**Overview** — 1-3 sentences on what the day was about
**Done** — the main results across sessions (bullets)
**Open** — unfinished work, risks, blockers (bullets)
**Tomorrow** — a short prioritized plan (numbered)

Merge overlapping points instead of repeating them per session; name a session only when it helps. At most ~15 bullets in total. ${LANGUAGE_RULE}

${blocks}`
}

export async function generateSessionSummary(
  raw: unknown,
  cwd: string,
  settings: Settings,
  env?: NodeJS.ProcessEnv
): Promise<GitResult> {
  const input = normalizeSessionSummaryInput(raw)
  if (!input) return { ok: false, message: 'Nothing to summarize in this session yet.' }
  return runAgent(sessionSummaryPrompt(input), cwd, settings, env)
}

export async function generateProjectSummary(
  raw: unknown,
  cwd: string,
  settings: Settings
): Promise<GitResult> {
  const input = normalizeProjectSummaryInput(raw)
  if (!input) return { ok: false, message: 'No session summaries to combine.' }
  return runAgent(projectSummaryPrompt(input), cwd, settings)
}
