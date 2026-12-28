import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { removeSplitPane, splitPaneAction } from './remove-chat-pane-from-split'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { setWorkspaceChatsCompleted } from '@/components/sidebar/chat-sidebar-preferences'
import { translate } from '@/i18n/i18n'

export function WorkspacePaneCloseButton({
  worktreeId,
  groupId,
  menuItem = false
}: {
  worktreeId: string
  groupId?: string
  menuItem?: boolean
}) {
  const confirm = useConfirmationDialog()
  const splitAction = useAppStore((state) => splitPaneAction(state, worktreeId, groupId))
  const closeWorkspace = async () => {
    if (splitAction) {
      removeSplitPane(worktreeId, groupId)
      return
    }
    let cancelClicked = false
    const shouldMarkDone = await confirm({
      title: translate(
        'auto.components.workspaceSplit.WorkspacePaneCloseButton.confirmMarkChatsDone',
        'Mark all chats in this workspace as Done?'
      ),
      description: translate(
        'auto.components.workspaceSplit.WorkspacePaneCloseButton.workspaceRemovedDescription',
        'The workspace will be removed from this window.'
      ),
      confirmLabel: translate(
        'auto.components.workspaceSplit.WorkspacePaneCloseButton.confirmYes',
        'Yes'
      ),
      cancelLabel: translate(
        'auto.components.workspaceSplit.WorkspacePaneCloseButton.confirmNo',
        'No'
      ),
      showCloseButton: true,
      confirmVariant: 'destructive',
      onCancelClicked: () => {
        cancelClicked = true
      }
    })
    if (shouldMarkDone) {
      const result = await useAppStore
        .getState()
        .updateWorktreeMeta(worktreeId, { workspaceStatus: 'completed' })
      if (!result.ok) {
        return
      }
      await setWorkspaceChatsCompleted(worktreeId, true)
    }
    if (shouldMarkDone || cancelClicked) {
      useAppStore.getState().setActiveWorktree(null)
    }
  }
  const label =
    splitAction === 'terminals' || splitAction === 'merge'
      ? translate('components.workspaceSplit.removePane', 'Remove pane from split')
      : translate('components.workspaceSplit.closeWorkspace', 'Close workspace')
  if (menuItem) {
    return <DropdownMenuItem onSelect={closeWorkspace}>{label}</DropdownMenuItem>
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={label}
          data-workspace-unsplit-button={worktreeId}
          onClick={(event) => {
            event.stopPropagation()
            void closeWorkspace()
          }}
        >
          <X className="size-3.5" aria-hidden="true" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
