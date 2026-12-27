import type { SDKSystemMessage, TabReviewerUsage } from '@proma/shared'

const TAB_REVIEW_USAGE = 'tab_review_usage'

/** 只在 JSONL 统计时读取，避免影响正文顺序、历史回填和最新一条消息的判定。 */
export function isTabReviewUsageMessage(row: unknown): boolean {
  return !!row && typeof row === 'object' && 'type' in row && row.type === 'system'
    && 'subtype' in row && row.subtype === TAB_REVIEW_USAGE
}

type SessionStorage = Pick<typeof import('./agent-session-manager'), 'getAgentSessionMeta' | 'appendSDKMessages'>

/** 按发起复核的会话记账。停止或换轮均不丢弃迟到的实报，也不向已删除的会话追写。 */
export function createTabUsageRecorder(sessionId: string, storage: SessionStorage): (receipt: TabReviewerUsage) => void {
  const recorded = new Set<string>()
  return receipt => {
    if (recorded.has(receipt.id)) return
    try {
      if (!storage.getAgentSessionMeta(sessionId)) return
      const message: SDKSystemMessage = {
        type: 'system', subtype: TAB_REVIEW_USAGE, session_id: sessionId,
        _createdAt: receipt.timestamp, _tabReviewUsage: [receipt],
      }
      storage.appendSDKMessages(sessionId, [message])
      recorded.add(receipt.id)
    } catch (error) {
      console.warn('[Tab 复核] 记录用量失败', error)
    }
  }
}
