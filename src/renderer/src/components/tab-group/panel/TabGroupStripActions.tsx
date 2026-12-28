import { useState } from 'react'
import { SquareTerminal } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { TOGGLE_QUICK_COMMANDS_MENU_EVENT } from '@/lib/terminal/quick-commands/quick-commands-menu-events'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { getIndexedReposById } from '@/store/repos/repository-catalog-index'
import { getRepoIdFromWorktreeId } from '../../../../../shared/worktree/id'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../../shared/workspace/identity/floating-workspace-id'
import { cn } from '@/lib/class-names'
import { TabBarQuickCommandsShortcutHost } from '../../tab-bar/quick-commands/TabBarQuickCommandsShortcutHost'
import { TabGroupPaneActionsMenu } from './TabGroupPaneActionsMenu'

type TabGroupStripActionsProps = {
  worktreeId: string
  groupId: string
  isFocused: boolean
  hasSplitGroups: boolean
  onCloseGroup?: () => void
}

export function TabGroupStripActions({
  worktreeId,
  groupId,
  isFocused,
  hasSplitGroups,
  onCloseGroup
}: TabGroupStripActionsProps): React.JSX.Element {
  const [paneActionsOpen, setPaneActionsOpen] = useState(false)
  const repoCandidate =
    worktreeId === FLOATING_TERMINAL_WORKTREE_ID ? null : getRepoIdFromWorktreeId(worktreeId)
  const hasQuickCommandsTarget = useAppStoreKey('repos', (repos) =>
    repoCandidate ? getIndexedReposById(repos, repoCandidate).length > 0 : false
  )

  const showCommandButton = useAppStoreKey(
    'settings',
    (settings) => settings?.showPaneCommandButton === true
  )

  return (
    <div
      className={cn(
        'group/strip-actions relative my-auto flex min-w-0 items-center gap-0.5 overflow-hidden pl-1.5 pr-0.5 transition-opacity duration-150 motion-reduce:transition-none',
        hasSplitGroups &&
          !isFocused &&
          'opacity-(--strip-unfocused-actions-opacity) hover:opacity-100 focus-within:opacity-100'
      )}
      style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
    >
      {/* Agency: Quick Commands stay in the shortcut and pane menu; the strip button is opt-in.
          The shortcut host sits outside the narrow-strip hidden slot so the key works at any width. */}
      {hasQuickCommandsTarget ? (
        <TabBarQuickCommandsShortcutHost
          worktreeId={worktreeId}
          groupId={groupId}
          isFocused={isFocused}
        />
      ) : null}
      {hasQuickCommandsTarget && showCommandButton && isFocused ? <PaneCommandButton /> : null}
      {hasSplitGroups || hasQuickCommandsTarget ? (
        <div className="contents @max-[114px]/tab-strip:hidden group-has-[[data-pinned-home-with-strip]]/tab-strip-row:@max-[154px]/tab-strip:hidden">
          <TabGroupPaneActionsMenu
            isFocused={isFocused}
            onCloseGroup={hasSplitGroups ? onCloseGroup : undefined}
            hasQuickCommandsTarget={hasQuickCommandsTarget}
            open={paneActionsOpen}
            onOpenChange={setPaneActionsOpen}
            worktreeId={worktreeId}
            groupId={groupId}
          />
        </div>
      ) : null}
    </div>
  )
}

function PaneCommandButton(): React.JSX.Element {
  const t = useTranslate()
  const label = t('settings.quickCommands.paneButtonLabel', 'Quick Commands')
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          data-quick-commands-trigger=""
          // Why: an outside press closes the open menu, and the click would then reopen it.
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            window.dispatchEvent(new CustomEvent(TOGGLE_QUICK_COMMANDS_MENU_EVENT))
          }}
          className="my-auto flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <SquareTerminal className="size-4" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={6}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}
