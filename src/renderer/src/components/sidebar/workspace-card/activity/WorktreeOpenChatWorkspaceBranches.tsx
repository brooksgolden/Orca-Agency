import React, { useMemo } from 'react'
import { useAppStore } from '@/store/index'
import { useNow } from '@/lib/window-activity/use-now'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import type { BranchContext } from './worktree-agent-branch-context'
import { useWorktreeAgentDisplay } from './use-worktree-agent-display'
import { useWorktreeAgentExpansionState } from './worktree-card-agents-expansion-state'
import { useFocusedAgentPaneKey } from './focused-agent-row-highlight'
import { useWorktreeAgentActivation } from './use-worktree-agent-activation'
import { useOpenChatBranches } from './use-worktree-open-chat-branches'

const noopSend = (): void => {}
const getAppStoreState = (): ReturnType<typeof useAppStore.getState> => useAppStore.getState()

type Props = {
  worktreeId: string
  executionHostId?: ExecutionHostId
  /** True only for the card's own workspace; its rows carry data-own-chat so CSS can hide a lone own chat. */
  ownWorkspace?: boolean
  renderBranch: (paneKey: string, context: BranchContext) => React.ReactNode
}

/**
 * One workspace's open chats as branch rows. It returns rows only: the list around it draws the
 * vertical line, using each row's first and last position among its siblings.
 */
export function WorktreeOpenChatWorkspaceBranches({
  worktreeId,
  executionHostId,
  ownWorkspace,
  renderBranch
}: Props) {
  const display = useWorktreeAgentDisplay()
  const expansionState = useWorktreeAgentExpansionState(worktreeId, executionHostId)
  const {
    expandedLineageParents,
    expandedIdleChildGroups,
    compactRootListExpanded,
    toggleLineageParent,
    toggleIdleChildGroup,
    toggleCompactRootList
  } = expansionState
  const items = useOpenChatBranches(worktreeId)
  const expansion = useMemo(
    () => ({
      expandedLineageParents,
      expandedIdleChildGroups,
      compactRootListExpanded,
      toggleLineageParent,
      toggleIdleChildGroup,
      toggleCompactRootList
    }),
    [
      expandedLineageParents,
      expandedIdleChildGroups,
      compactRootListExpanded,
      toggleLineageParent,
      toggleIdleChildGroup,
      toggleCompactRootList
    ]
  )
  const focusedPaneKey = useFocusedAgentPaneKey(worktreeId)
  const onActivate = useWorktreeAgentActivation(worktreeId, executionHostId)
  const { dropAgentStatus: onDismiss } = getAppStoreState()
  const now = useNow(30_000)
  const fallbackRows = useMemo(
    () => new Map(items.map((item) => [item.paneKey, item.row] as const)),
    [items]
  )
  const notLivePaneKeys = useMemo(
    () => new Set(items.filter((item) => !item.live).map((item) => item.paneKey)),
    [items]
  )
  const context = useMemo<BranchContext>(
    () => ({
      worktreeId,
      agentActivityDisplayMode: display.agentActivityDisplayMode,
      showAgentModels: display.showAgentModels,
      expansion,
      focusedPaneKey,
      onActivate,
      onDismiss,
      targets: null,
      onSend: noopSend,
      toggleLineage: toggleLineageParent,
      toggleIdle: toggleIdleChildGroup,
      now,
      fallbackRows,
      notLivePaneKeys,
      flatChildren: true
    }),
    [
      worktreeId,
      display.agentActivityDisplayMode,
      display.showAgentModels,
      expansion,
      focusedPaneKey,
      onActivate,
      onDismiss,
      toggleLineageParent,
      toggleIdleChildGroup,
      now,
      fallbackRows,
      notLivePaneKeys
    ]
  )
  return (
    <>
      {items.map((item) => (
        <div
          key={item.paneKey}
          className="group/branch relative min-w-0 py-0.5 ps-4"
          data-open-chat-branch=""
          data-own-chat={ownWorkspace ? '' : undefined}
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-0 left-1.5 top-0 w-px bg-muted-foreground/40 group-first/branch:-top-1 group-last/branch:bottom-1/2"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-1.5 top-1/2 h-px w-2.5 bg-muted-foreground/40"
          />
          {renderBranch(item.paneKey, context)}
        </div>
      ))}
    </>
  )
}
