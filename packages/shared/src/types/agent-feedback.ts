/** Agent 运行中的轻量反馈，不携带用户正文、凭据或原始工具输出。 */
export interface AgentInputReceipt {
  messageId: string
  status: 'queued' | 'consumed' | 'handled' | 'cancelled'
  timestamp: number
}

export interface AgentToolFeedback {
  toolUseId: string
  toolName: string
  phase: 'running' | 'completed'
  elapsedSeconds?: number
  label?: string
}

export type AgentRuntimeFeedback =
  | { kind: 'input'; receipt: AgentInputReceipt }
  | { kind: 'tool'; tool: AgentToolFeedback }

export interface AgentRuntimeFeedbackEvent {
  type: 'runtime_feedback'
  runStartedAt: number
  feedback: AgentRuntimeFeedback
}
