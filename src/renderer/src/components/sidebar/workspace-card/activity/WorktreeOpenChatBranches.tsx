import React, { useMemo } from 'react'
import { useAppStoreFields } from '@/store/use-app-store-keys'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import { getIndexedWorktreesById } from '@/store/slices/worktrees/listing/worktree-catalog-index'
import { findWorkspaceSplitPartner } from '@/lib/workspace-split-layout'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import {
  getExecutionHostIdFromWorktreeHostIdentity,
  getWorktreeIdFromHostIdentity
} from '../../../../../../shared/worktree/host-qualified-identity'
import {
  lineageIdentities,
  type WorktreeLineageSource
} from '../../../../../../shared/sidebar-list/worktree-lineage-range'
import type { BranchContext } from './worktree-agent-branch-context'
import { WorktreeOpenChatWorkspaceBranches } from './WorktreeOpenChatWorkspaceBranches'

const stopBubble = (event: React.SyntheticEvent) => event.stopPropagation()

type FoldedWorkspaceRef = {
  key: string
  worktreeId: string
  executionHostId: ExecutionHostId | undefined
}

const EMPTY_FOLDED_WORKSPACES: readonly FoldedWorkspaceRef[] = []

function toFoldedWorkspaceRefs(
  source: WorktreeLineageSource | undefined
): readonly FoldedWorkspaceRef[] {
  if (!source) {
    return EMPTY_FOLDED_WORKSPACES
  }
  return [...lineageIdentities(source)].map((identity) => ({
    key: identity,
    worktreeId: getWorktreeIdFromHostIdentity(identity),
    executionHostId: getExecutionHostIdFromWorktreeHostIdentity(identity)
  }))
}

type Props = {
  worktreeId: string
  executionHostId?: ExecutionHostId
  /** Every workspace folded under this card, in lineage order; their chats list after this one's. */
  foldedDescendants?: WorktreeLineageSource
  className?: string
  renderBranch: (paneKey: string, context: BranchContext) => React.ReactNode
}

/** This workspace's split partner name; reads only that partner, so other workspaces never re-render the card. */
function useSplitPartnerLabel(worktreeId: string): string | null {
  const t = useTranslate()
  const partner = useAppStoreFields(['workspaceSplitGroups', 'worktreesByRepo'], (state) => {
    const partnerId = findWorkspaceSplitPartner(state.workspaceSplitGroups, worktreeId)
    if (!partnerId) {
      return null
    }
    const copy = getIndexedWorktreesById(selectWorktreesByRepo(state), partnerId)[0]
    if (!copy) {
      return ''
    }
    return copy.displayName || copy.path.split(/[\\/]/).findLast(Boolean) || copy.path
  })
  if (partner === null) {
    return null
  }
  return (
    partner || t('auto.components.sidebar.WorktreeCardAgents.splitPartner', 'another workspace')
  )
}

/** Open chats as branches: every chat of this workspace and of each workspace folded into it. */
export function WorktreeOpenChatBranches({
  worktreeId,
  executionHostId,
  foldedDescendants,
  className,
  renderBranch
}: Props) {
  const t = useTranslate()
  const partnerLabel = useSplitPartnerLabel(worktreeId)
  const folded = useMemo(() => toFoldedWorkspaceRefs(foldedDescendants), [foldedDescendants])
  // The list hides itself through CSS when its only row is this workspace's own chat. Counting the
  // folded children in React would need hooks in a loop, and :only-child sees them all at once.
  return (
    <>
      {partnerLabel ? (
        <div
          className="mt-1 min-w-0 truncate ps-4 text-2xs text-muted-foreground"
          data-split-partner=""
        >
          {t('auto.components.sidebar.WorktreeCardAgents.splitWith', 'Split with {{value0}}', {
            value0: partnerLabel
          })}
        </div>
      ) : null}
      <div
        className={cn(
          'flex flex-col mt-1 empty:hidden has-[>[data-own-chat]:only-child]:hidden',
          className
        )}
        onClick={stopBubble}
        onDoubleClick={stopBubble}
        onMouseDown={stopBubble}
        onPointerDown={stopBubble}
        role="tree"
        aria-label={t('auto.components.sidebar.WorktreeCardAgents.1b0a156717', 'Agents')}
        data-open-chat-branches=""
      >
        <WorktreeOpenChatWorkspaceBranches
          worktreeId={worktreeId}
          executionHostId={executionHostId}
          ownWorkspace
          renderBranch={renderBranch}
        />
        {folded.map((workspace) => (
          <WorktreeOpenChatWorkspaceBranches
            key={workspace.key}
            worktreeId={workspace.worktreeId}
            executionHostId={workspace.executionHostId}
            renderBranch={renderBranch}
          />
        ))}
      </div>
    </>
  )
}
