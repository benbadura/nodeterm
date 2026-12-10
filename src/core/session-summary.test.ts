import { describe, expect, it } from 'vitest'
import { generateProjectSummary, generateSessionSummary, projectSummaryPrompt, sessionSummaryPrompt } from './session-summary'
import type { Settings } from '../shared/types'

describe('session summary prompts', () => {
  it('names the source and carries the content', () => {
    const p = sessionSummaryPrompt({ title: 'API work', agentId: 'claude', source: 'transcript', content: 'USER: hi' })
    expect(p).toContain('conversation of an AI coding agent session')
    expect(p).toContain('Session title: API work')
    expect(p).toContain('USER: hi')
  })

  it('lists every session in the project prompt', () => {
    const p = projectSummaryPrompt({ projectName: 'nodeterm', sessions: [{ title: 'A', summary: 'one' }, { title: '', summary: 'two' }] })
    expect(p).toContain('("nodeterm")')
    expect(p).toContain('#### Session 1: A\none')
    expect(p).toContain('#### Session 2\ntwo')
  })

  it('refuses invalid input without spawning an agent', async () => {
    const settings = {} as Settings
    expect((await generateSessionSummary({ source: 'output', content: '' }, '', settings)).ok).toBe(false)
    expect((await generateProjectSummary({ sessions: [] }, '', settings)).ok).toBe(false)
  })
})
