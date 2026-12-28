import type { useWorktreeAgentDisplay } from './use-worktree-agent-display'

import type { useWorktreeAgentExpansionState } from './worktree-card-agents-expansion-state'
import type { DashboardAgentRow } from '@/components/dashboard/rows/dashboard-agent-row'

export type SendTarget = { status: 'eligible' | 'disabled' | 'sending'; disabledReason?: string }

export type BranchContext = {
  worktreeId: string
  agentActivityDisplayMode: ReturnType<typeof useWorktreeAgentDisplay>['agentActivityDisplayMode']
  showAgentModels: boolean
  expansion: ReturnType<typeof useWorktreeAgentExpansionState>
  focusedPaneKey: string | null
  onActivate: (tabId: string, paneKey: string) => void
  onDismiss: (paneKey: string) => void
  targets: Map<string, SendTarget> | null
  onSend: (paneKey: string) => void
  toggleLineage: (paneKey: string) => void
  toggleIdle: (paneKey: string) => void
  now: number
  /** Open-chats branches: rows that the projection does not own, keyed by pane key. */
  fallbackRows?: ReadonlyMap<string, DashboardAgentRow>
  /** Open-chats branches whose chat is saved or idle; dismiss has nothing to clear for them. */
  notLivePaneKeys?: ReadonlySet<string>
  /** Open-chats branches list each chat once, so nested lineage children are not drawn under their parent. */
  flatChildren?: boolean
}
