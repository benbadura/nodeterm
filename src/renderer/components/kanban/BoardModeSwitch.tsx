import { createContext, useContext } from 'react'

type BoardMode = 'sessions' | 'tasks'

export const BoardModeContext = createContext<{
  mode: BoardMode
  busy: boolean
  error: string
  enableProject?: string
  choose(mode: BoardMode): void
} | null>(null)

/** The same entry point stays in both board modes, including before the first opt-in. */
export function BoardModeSwitch(): React.JSX.Element | null {
  const control = useContext(BoardModeContext)
  if (!control) return null
  return (
    <>
      <div className="kanban-source-filter kanban-mode-switch" role="group" aria-label="Board mode" aria-busy={control.busy}>
        {(['sessions', 'tasks'] as const).map(mode => (
          <button
            key={mode}
            type="button"
            className={`kanban-source-filter__button${control.mode === mode ? ' is-active' : ''}`}
            aria-pressed={control.mode === mode}
            disabled={control.busy}
            title={mode === 'tasks' && control.enableProject ? `Enable task board for ${control.enableProject}` : undefined}
            onClick={() => { if (mode !== control.mode) control.choose(mode) }}
          >
            {mode === 'tasks' ? 'Tasks' : 'Sessions'}
          </button>
        ))}
      </div>
      {control.error && <span className="readiness-error" role="alert">{control.error}</span>}
    </>
  )
}
