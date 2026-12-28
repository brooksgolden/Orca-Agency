import { Expand, X } from 'lucide-react'
import { useAppStore } from '@/store'
import { removeSplitPane, splitPaneAction } from '../../workspace-split/remove-chat-pane-from-split'
import { ContextMenuItem, ContextMenuSeparator } from '@/components/ui/context-menu'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'

export function CloseSplitPaneMenuItem({
  onCloseSplitPane,
  worktreeId,
  groupId,
  terminalTabId,
  menuKind = 'dropdown'
}: {
  menuKind?: 'dropdown' | 'context'
  onCloseSplitPane: (() => void) | undefined
  worktreeId: string
  groupId: string
  terminalTabId?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const Item = menuKind === 'context' ? ContextMenuItem : DropdownMenuItem
  const Separator = menuKind === 'context' ? ContextMenuSeparator : DropdownMenuSeparator
  const action = useAppStore((state) => splitPaneAction(state, worktreeId, groupId, terminalTabId))
  const canShowSeparate = action === 'workspace' || action === 'terminals'
  if (!onCloseSplitPane && !canShowSeparate) {
    return null
  }
  return (
    <>
      <Separator />
      {canShowSeparate ? (
        <Item onSelect={() => removeSplitPane(worktreeId, groupId, true, terminalTabId)}>
          <Expand className="size-3.5" />
          {t('components.workspaceSplit.viewInOwnWindow', 'View in own window')}
        </Item>
      ) : null}
      {onCloseSplitPane ? (
        <Item variant="destructive" onSelect={onCloseSplitPane}>
          <X className="size-3.5" />
          {t('auto.components.tab.group.TabGroupPanel.closePaneColumn', 'Close split pane')}
        </Item>
      ) : null}
    </>
  )
}
