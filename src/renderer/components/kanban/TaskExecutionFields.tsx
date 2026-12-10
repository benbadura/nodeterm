import { useId } from 'react'
import { AGENT_CONFIG, BUILTIN_AGENT_IDS, canSwitchModel, capabilityAgentId } from '@shared/agents/config'
import { agentEffortLevels, type AgentEffort } from '@shared/agents/effort'
import { modelsForAgent } from '@shared/agents/model-gateway'
import type { TaskExecutionSettings } from '@shared/tasks'
import { useSettings } from '../../state/settings'
import { useModelGateway } from '../../state/modelGateway'

export function TaskExecutionFields({ value, onChange, disabled = false }: {
  value: TaskExecutionSettings; onChange(value: TaskExecutionSettings): void; disabled?: boolean
}) {
  const settings = useSettings(s => s.settings)
  const models = useModelGateway(s => s.models)
  const listId = useId()
  const levels = agentEffortLevels(value.agentId)
  const patch = (next: Partial<TaskExecutionSettings>) => onChange({ ...value, ...next })
  return <div className="task-inline task-execution-fields">
    <label>Agent<select aria-label="Agent" disabled={disabled} value={value.agentId} onChange={e => onChange({ agentId: e.target.value })}>
      {BUILTIN_AGENT_IDS.filter(id => !settings.disabledAgents?.includes(id)).map(id => <option key={id} value={id}>{AGENT_CONFIG[id].label}</option>)}
      {settings.customAgents.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}
    </select></label>
    {canSwitchModel(value.agentId) && <label>Model<input aria-label="Model" disabled={disabled} list={listId} maxLength={256} placeholder="Agent default or model ID" value={value.model ?? ''} onChange={e => patch({ model: e.target.value || undefined })} />
      <datalist id={listId}>{modelsForAgent(models, value.agentId).map(m => <option key={m.id} value={m.id}>{m.name ?? m.id}</option>)}</datalist>
    </label>}
    {!!levels.length && <label>Effort<select aria-label="Effort" disabled={disabled} value={value.effort ?? ''} onChange={e => patch({ effort: (e.target.value || undefined) as AgentEffort | undefined })}>
      <option value="">Agent default</option>{levels.map(level => <option key={level} value={level}>{level === 'xhigh' ? 'Extra high' : level[0].toUpperCase() + level.slice(1)}</option>)}
    </select></label>}
    {capabilityAgentId(value.agentId) === 'claude' && <label>Account<select aria-label="Account" disabled={disabled} value={value.accountId ?? ''} onChange={e => patch({ accountId: e.target.value || undefined })}>
      <option value="">Project default</option>{settings.claudeAccounts.filter(a => !a.host && !a.pending).map(a => <option key={a.id} value={a.id}>{a.label}</option>)}
    </select></label>}
  </div>
}
