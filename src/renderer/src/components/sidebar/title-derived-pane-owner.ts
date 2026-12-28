import type { AgentType } from '../../../../shared/agent-status/contracts/agent-status-types'
import { resolvePaneAgentOwner } from '../../../../shared/agent-status/identity/pane-agent-owner'
import { makePaneKey } from '../../../../shared/workspace-layout/stable-pane-id'
import type {
  TerminalLayoutSnapshot,
  TerminalTab
} from '../../../../shared/workspace-layout/terminal-tab-types'
import type { PaneForegroundAgentEntry } from '@/store/slices/agent-status/pane-authority/pane-foreground-agent'

export function resolveTitleDerivedPaneOwner(
  tab: TerminalTab,
  layout: TerminalLayoutSnapshot | undefined,
  leafId: string,
  foregroundAgentsByPaneKey?: Record<
    string,
    Pick<PaneForegroundAgentEntry, 'agent' | 'agentEvidence' | 'shellForeground'>
  >
): AgentType | null {
  const foreground = foregroundAgentsByPaneKey?.[makePaneKey(tab.id, leafId)]
  if (
    foreground?.agent &&
    foreground.agentEvidence === 'process-read' &&
    !foreground.shellForeground
  ) {
    return foreground.agent
  }
  // A tab's launch identity belongs to a pane only while the tab has one leaf.
  if (layout?.root?.type !== 'leaf' || layout.root.leafId !== leafId) {
    return null
  }
  return resolvePaneAgentOwner({ launchAgent: tab.launchAgent })
}
