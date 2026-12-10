import { afterEach, describe, expect, it } from 'vitest'
import { TerminalEmulator, setEmulatorParseErrorReporter } from './terminal-emulator'

const emulators: TerminalEmulator[] = []
function emulator(cols = 20, rows = 4): TerminalEmulator {
  const e = new TerminalEmulator({ cols, rows, scrollback: 1000 })
  emulators.push(e)
  return e
}
afterEach(() => {
  for (const e of emulators.splice(0)) e.dispose()
})

/** The visible text of a keyframe, with SGR and cursor-move CSIs removed. */
function text(screen: string): string {
  // eslint-disable-next-line no-control-regex
  return screen.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
}

describe('TerminalEmulator.captureVisible (the visible-screen capture)', () => {
  it('returns exactly the visible rows — no history — with the cursor and SGR', async () => {
    const e = emulator()
    let data = ''
    for (let i = 0; i < 300; i++) data += `line ${i}\r\n`
    data += '\x1b[31mred\x1b[0m tail'
    await e.write(data)
    const cap = e.captureVisible()
    expect(cap.altScreen).toBe(false)
    expect(cap.screen.endsWith('\n')).toBe(true)
    expect(cap.screen).toContain('\x1b[31mred')
    expect(cap.screen).not.toContain('\r\n')
    expect(text(cap.screen).split('\n').slice(0, 4)).toEqual([
      'line 297',
      'line 298',
      'line 299',
      'red tail'
    ])
    expect(cap.cursor).toEqual({ x: 8, y: 3 })
    // The scrollback is still there for the warm-attach replay; the keyframe just never carries it.
    expect(e.serialize()).toContain('line 0')
  })

  it('reports the cursor where the app moved it, viewport-relative', async () => {
    const e = emulator()
    await e.write('a\r\nb\r\nc\x1b[1;5H')
    expect(e.captureVisible().cursor).toEqual({ x: 4, y: 0 })
  })

  it('captures the ALTERNATE screen alone, and says so', async () => {
    const e = emulator()
    await e.write('shell line\r\n$ vim\r\n')
    await e.write('\x1b[?1049h\x1b[Hfull screen app\r\n~')
    const cap = e.captureVisible()
    expect(cap.altScreen).toBe(true)
    expect(text(cap.screen)).toContain('full screen app')
    expect(text(cap.screen)).not.toContain('shell line')
    expect(cap.screen).not.toContain('\x1b[?1049h')
    // Back on the normal screen, the keyframe is the shell's again.
    await e.write('\x1b[?1049l')
    const back = e.captureVisible()
    expect(back.altScreen).toBe(false)
    expect(text(back.screen)).toContain('shell line')
    expect(text(back.screen)).not.toContain('full screen app')
  })

  it('keeps the private-mode tail a mid-stream viewer never saw', async () => {
    const e = emulator()
    await e.write('\x1b[?2004h\x1b[?1hprompt> ')
    const cap = e.captureVisible()
    expect(cap.screen).toContain('\x1b[?2004h')
    expect(cap.screen).toContain('\x1b[?1h')
  })

  it('is empty for a session that never painted', () => {
    expect(emulator().captureVisible()).toEqual({
      screen: '',
      cursor: { x: 0, y: 0 },
      altScreen: false
    })
  })
})

describe('captureVisible tail', () => {
  it("drops the serializer's relative cursor restore so the trailing newline cannot misplace it", async () => {
    const e = emulator()
    await e.write('one\r\ntwo\x1b[1;1H')
    const cap = e.captureVisible()
    expect(cap.screen).toBe('one\ntwo\n')
    expect(cap.cursor).toEqual({ x: 0, y: 0 })
  })
})

describe('TerminalEmulator scrollback cap (Windows session-host memory bound)', () => {
  function lines(from: number, to: number): string {
    let data = ''
    for (let i = from; i < to; i++) data += `line ${i}\r\n`
    return data
  }

  it('caps a raw 50,000-line request at the renderer cap, so history stays bounded', async () => {
    const rows = 4
    const e = new TerminalEmulator({ cols: 20, rows, scrollback: 50000 })
    emulators.push(e)
    const term = (e as unknown as { term: { options: { scrollback: number }; buffer: { normal: { length: number } } } }).term
    expect(term.options.scrollback).toBe(10000)

    await e.write(lines(0, 20000))
    expect(term.buffer.normal.length).toBeLessThanOrEqual(10000 + rows)

    // The warm-attach replay is bounded by the same cap: the oldest lines are gone.
    const screen = e.serialize()
    expect(screen.split('\r\n').length).toBeLessThanOrEqual(10000 + rows)
    const rowsText = text(screen).split('\r\n')
    expect(rowsText).not.toContain('line 0')
    expect(rowsText).toContain('line 19999')
  })

  it('keeps a request below the cap as asked', () => {
    const e = new TerminalEmulator({ cols: 20, rows: 4, scrollback: 3000 })
    emulators.push(e)
    expect((e as unknown as { term: { options: { scrollback: number } } }).term.options.scrollback).toBe(3000)
  })
})

type ParserHost = {
  term: {
    parser: {
      registerCsiHandler(id: { prefix?: string; final: string }, cb: () => boolean): unknown
    }
  }
}

/** Resolves to 'timeout' instead of hanging the test when a write never completes. */
function within<T>(p: Promise<T>, ms = 1000): Promise<T | 'timeout'> {
  return Promise.race([p, new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), ms))])
}

describe('TerminalEmulator parse guard', () => {
  afterEach(() => setEmulatorParseErrorReporter(() => {}))

  it('installs on the pinned xterm internals', () => {
    const reports: string[] = []
    setEmulatorParseErrorReporter((d) => reports.push(d))
    const emu = new TerminalEmulator({ cols: 40, rows: 5, scrollback: 100 })
    expect(reports).toEqual([])
    emu.dispose()
  })

  it('keeps writing after the parser throws instead of wedging every later write', async () => {
    // Unguarded, @xterm/headless 6.0.0 never runs another write callback after one parser throw,
    // so the session host's outputTail (and every attach/serialize behind it) hung for good.
    const reports: string[] = []
    setEmulatorParseErrorReporter((d) => reports.push(d))
    const emu = new TerminalEmulator({ cols: 40, rows: 5, scrollback: 100 })
    ;(emu as unknown as ParserHost).term.parser.registerCsiHandler(
      { prefix: '>', final: 'q' },
      () => {
        throw new Error('boom')
      }
    )
    await emu.write('one ')
    expect(await within(emu.write('\x1b[>qlost'))).toBeUndefined()
    expect(await within(emu.write(' three'))).toBeUndefined()
    // The parser is back in ground state: the next chunk is text, not the tail of a sequence.
    expect(emu.serialize()).toContain('one  three')
    expect(reports).toHaveLength(1)
    expect(reports[0]).toContain('boom')
    emu.dispose()
  })
})
