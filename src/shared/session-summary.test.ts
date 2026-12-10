import { describe, expect, it } from 'vitest'
import type { ChatMessage } from './types'
import {
  chatMessagesToSummaryText,
  normalizeProjectSummaryInput,
  normalizeSessionSummaryInput,
  summaryNoteText,
  SUMMARY_CONTENT_MAX,
  tailChars
} from './session-summary'

const NOW = Date.UTC(2026, 11, 10, 18)
const msg = (role: ChatMessage['role'], text: string, at?: number): ChatMessage => ({
  role,
  parts: [{ kind: 'text', text }],
  ...(at !== undefined ? { at } : {})
})

describe('chatMessagesToSummaryText', () => {
  it('keeps only the last 24h when the read holds newer messages', () => {
    const text = chatMessagesToSummaryText(
      [msg('user', 'old task', NOW - 3 * 86_400_000), msg('user', 'fix login', NOW - 3_600_000), msg('assistant', 'done', NOW)],
      { now: NOW }
    )
    expect(text).not.toContain('old task')
    expect(text).toContain('USER: fix login')
    expect(text).toContain('AGENT: done')
  })

  it('keeps everything when no message carries a time', () => {
    expect(chatMessagesToSummaryText([msg('user', 'a'), msg('assistant', 'b')], { now: NOW })).toBe('USER: a\n\nAGENT: b')
  })

  it('renders tool calls as one line and drops thinking', () => {
    const text = chatMessagesToSummaryText(
      [{ role: 'assistant', parts: [{ kind: 'thinking', text: 'secret' }, { kind: 'tool', name: 'Bash', arg: 'npm\ntest', result: 'ok' }] }],
      { now: NOW }
    )
    expect(text).toBe('AGENT: [tool Bash: npm test → ok]')
  })

  it('keeps the newest characters', () => {
    const text = chatMessagesToSummaryText([msg('user', 'x'.repeat(100)), msg('user', 'tail')], { now: NOW, maxChars: 30 })
    expect(text.length).toBeLessThanOrEqual(30)
    expect(text.endsWith('tail')).toBe(true)
  })
})

describe('normalize inputs', () => {
  it('refuses an empty or malformed session request', () => {
    expect(normalizeSessionSummaryInput(null)).toBeNull()
    expect(normalizeSessionSummaryInput({ source: 'output', content: '  ' })).toBeNull()
    expect(normalizeSessionSummaryInput({ source: 'other', content: 'x' })).toBeNull()
  })

  it('caps content and cleans the title', () => {
    const r = normalizeSessionSummaryInput({ source: 'output', content: 'y'.repeat(SUMMARY_CONTENT_MAX + 50), title: 'a\nb' })
    expect(r?.content.length).toBe(SUMMARY_CONTENT_MAX)
    expect(r?.title).toBe('a b')
  })

  it('drops sessions without a summary', () => {
    expect(normalizeProjectSummaryInput({ sessions: [{ title: 't', summary: ' ' }] })).toBeNull()
    expect(normalizeProjectSummaryInput({ projectName: 'p', sessions: [{ title: 't', summary: 's' }, 5] })).toEqual({
      projectName: 'p',
      sessions: [{ title: 't', summary: 's' }]
    })
  })
})

describe('helpers', () => {
  it('cuts a tail at a line boundary', () => {
    expect(tailChars('aaaa\nbbbb', 6)).toBe('bbbb')
  })

  it('dates the note heading', () => {
    expect(summaryNoteText('Summary', '- x', new Date(2026, 0, 2))).toBe('### Summary · 2026-01-02\n\n- x\n')
  })
})
