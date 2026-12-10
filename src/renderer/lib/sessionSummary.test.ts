import { describe, expect, it, vi } from 'vitest'
import type { CanvasNode } from '../state/workspace'
import {
  findSummaryNote,
  projectNotePlacement,
  readSummaryInput,
  sessionNotePlacement,
  summarizeSessions,
  summaryResultText,
  summaryTargets,
  type SummaryTarget
} from './sessionSummary'

const node = (id: string, type: string, data: Record<string, unknown>, extra: Partial<CanvasNode> = {}): CanvasNode =>
  ({ id, type, position: { x: 0, y: 0 }, data: { title: id, group: null, color: '#0a84ff', ...data }, ...extra }) as CanvasNode

describe('summaryTargets', () => {
  it('takes agent terminals only, created or observed', () => {
    const nodes = [
      node('a', 'terminal', { agentId: 'claude', agentSessionId: 'sess-1', cwd: '/p' }),
      node('b', 'terminal', {}),
      node('c', 'terminal', {}),
      node('s', 'sticky', { text: 'x' })
    ]
    const t = summaryTargets(nodes, { c: { agentId: 'codex', sessionId: 'live-c' } })
    expect(t.map((x) => x.id)).toEqual(['a', 'c'])
    expect(t[0]).toMatchObject({ agentId: 'claude', sessionId: 'sess-1', transcriptCwd: undefined, spawnCwd: '/p' })
    expect(t[1]).toMatchObject({ agentId: 'codex', sessionId: 'live-c' })
  })

  it('never hands the launch id to an observed agent, and spawns SSH nodes locally', () => {
    const t = summaryTargets([node('a', 'terminal', { agentSessionId: 'sess-1', cwd: '/remote', sshRemoteTmux: true })], {
      a: { agentId: 'claude' }
    })
    expect(t[0].sessionId).toBeUndefined()
    expect(t[0].spawnCwd).toBe('')
  })
})

describe('readSummaryInput', () => {
  const t: SummaryTarget = { id: 'a', title: 'A', agentId: 'claude', sessionId: 's', spawnCwd: '' }
  it('prefers the transcript', async () => {
    const io = {
      chat: { readTranscript: vi.fn().mockResolvedValue({ found: true, messages: [{ role: 'user', parts: [{ kind: 'text', text: 'hi' }] }] }) },
      pty: { capture: vi.fn() }
    }
    expect(await readSummaryInput(t, io)).toMatchObject({ source: 'transcript', content: 'USER: hi' })
    expect(io.pty.capture).not.toHaveBeenCalled()
  })

  it('falls back to the captured output, and to null when there is none', async () => {
    const io = { chat: { readTranscript: vi.fn().mockRejectedValue(new Error('x')) }, pty: { capture: vi.fn().mockResolvedValue('$ ls  \n\n\n\nfile') } }
    expect(await readSummaryInput(t, io)).toMatchObject({ source: 'output', content: '$ ls\n\nfile' })
    io.pty.capture.mockResolvedValue('   ')
    expect(await readSummaryInput(t, io)).toBeNull()
  })
})

describe('placement', () => {
  it('puts a session note right of its terminal, in its frame', () => {
    const term = node('a', 'terminal', {}, { position: { x: 100, y: 50 }, width: 600, parentId: 'g' })
    expect(sessionNotePlacement(term)).toEqual({ topLeft: { x: 740, y: 50 }, parentId: 'g' })
  })

  it('puts the project card above the top-level content', () => {
    const nodes = [node('a', 'terminal', {}, { position: { x: 100, y: 200 } }), node('b', 'terminal', {}, { position: { x: 50, y: 900 } })]
    expect(projectNotePlacement(nodes)).toEqual({ x: 50, y: 200 - 520 - 80 })
  })

  it('finds an existing summary note', () => {
    const nodes = [node('n', 'sticky', { summaryFor: 'a' })]
    expect(findSummaryNote(nodes, 'a')?.id).toBe('n')
    expect(findSummaryNote(nodes, 'b')).toBeUndefined()
  })
})

describe('summarizeSessions', () => {
  const targets: SummaryTarget[] = ['a', 'b', 'c'].map((id) => ({ id, title: id.toUpperCase(), agentId: 'claude', spawnCwd: '' }))
  it('counts outcomes and keeps canvas order', async () => {
    const write = vi.fn().mockReturnValue(true)
    const p = await summarizeSessions(targets, {
      read: async (t) => (t.id === 'b' ? null : { title: t.title, source: 'output', content: 'x' }),
      generate: async (_i, t) => (t.id === 'c' ? { ok: false, message: 'nope' } : { ok: true, message: `sum ${t.id}` }),
      write
    })
    expect(p).toMatchObject({ written: 1, skipped: 1, failed: 1, completed: 3, stopped: false })
    expect(p.summaries).toEqual([{ title: 'A', summary: 'sum a' }])
    expect(summaryResultText(p, 'written')).toContain('1 session note + project card')
  })

  it('stops when a write cannot happen', async () => {
    const p = await summarizeSessions(targets, {
      read: async (t) => ({ title: t.title, source: 'output', content: 'x' }),
      generate: async () => ({ ok: true, message: 's' }),
      write: () => false
    })
    expect(p.stopped).toBe(true)
    expect(p.written).toBe(0)
    expect(summaryResultText(p, 'skipped')).toContain('stopped')
  })
})

describe('summaryNoteLink', () => {
  it('is a note link from the sticky to its terminal, in planBridges shape', async () => {
    const { summaryNoteLink } = await import('./sessionSummary')
    const { planBridges } = await import('@shared/canvas-link')
    const planned = planBridges('t', ['n'], (id) => ({ kind: id === 'n' ? 'sticky' : 'terminal', contextCapable: true }), [])
    expect(summaryNoteLink('n', 't')).toEqual(planned.edges[0])
  })
})
