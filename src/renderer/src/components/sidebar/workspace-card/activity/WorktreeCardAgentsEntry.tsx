import React from 'react'
import { AgentBranch, WorktreeCardMainAgents } from './WorktreeCardAgents'
import type { WorktreeLineageSource } from '../../../../../../shared/sidebar-list/worktree-lineage-range'
import { useOpenChatBranchesEnabled } from './use-worktree-open-chat-branches'
import { WorktreeOpenChatBranches } from './WorktreeOpenChatBranches'

/** Main's agent list, or the open-chat branch list when the `openChatsAsBranches` setting is on. */
export default React.memo(function WorktreeCardAgentsEntry({
  foldedDescendants,
  ...props
}: React.ComponentProps<typeof WorktreeCardMainAgents> & {
  foldedDescendants?: WorktreeLineageSource
}) {
  const openChatsAsBranches = useOpenChatBranchesEnabled()
  return openChatsAsBranches ? (
    <WorktreeOpenChatBranches
      worktreeId={props.worktreeId}
      executionHostId={props.executionHostId}
      foldedDescendants={foldedDescendants}
      className={props.className}
      renderBranch={(paneKey, context) => (
        <AgentBranch paneKey={paneKey} context={context} timerActive root={false} />
      )}
    />
  ) : (
    <WorktreeCardMainAgents {...props} />
  )
})
