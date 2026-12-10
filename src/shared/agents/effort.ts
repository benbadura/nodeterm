import { capabilityAgentId } from './config'
import { shellSingleQuote } from '../shell-quote'

export type AgentEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export function agentEffortLevels(agentId: string): readonly AgentEffort[] {
  switch (capabilityAgentId(agentId)) {
    case 'claude': return ['low', 'medium', 'high', 'xhigh', 'max']
    case 'codex': return ['low', 'medium', 'high', 'xhigh']
    default: return []
  }
}

export function agentEffortArgs(agentId: string, effort?: AgentEffort): string[] {
  if (effort === undefined) return []
  if (!agentEffortLevels(agentId).includes(effort)) throw new Error('Choose a supported effort level for this agent.')
  return capabilityAgentId(agentId) === 'codex'
    ? ['-c', `model_reasoning_effort="${effort}"`]
    : ['--effort', effort]
}

export function withAgentEffort(command: string, agentId: string, effort?: AgentEffort): string {
  const args = agentEffortArgs(agentId, effort)
  return args.length ? `${command} ${args.map(shellSingleQuote).join(' ')}` : command
}
