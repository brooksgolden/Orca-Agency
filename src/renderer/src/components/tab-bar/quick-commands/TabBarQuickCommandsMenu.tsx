import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Popover, PopoverAnchor } from '@/components/ui/popover'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { useLatchedOpen } from '@/app-shell/root-surfaces/use-latched-open'
import { useTabBarQuickCommandsShortcut } from './tab-bar-quick-commands-shortcut'
import type {
  HostedTerminalQuickCommand,
  TerminalQuickCommandHost
} from '@/lib/terminal/quick-commands/use-terminal-quick-command-hosts'

const LazyTabBarQuickCommandsMenuContent = lazyWithRetry(
  () =>
    import('./TabBarQuickCommandsMenuContent').then((module) => ({
      default: module.TabBarQuickCommandsMenuContent
    })),
  { reloadKey: 'tab-bar-quick-commands-menu-content' }
)

type TabBarQuickCommandsMenuProps = {
  isFocused: boolean
  repoCommands: readonly HostedTerminalQuickCommand[]
  globalCommands: readonly HostedTerminalQuickCommand[]
  mostRecent: HostedTerminalQuickCommand | null
  addHosts: readonly TerminalQuickCommandHost[]
  hostLoadFailed: boolean
  hostOwnershipPending: boolean
  onAddCommand: (hostId: TerminalQuickCommandHost['hostId']) => void
  onDeleteCommand: (entry: HostedTerminalQuickCommand) => void
  onEditCommand: (entry: HostedTerminalQuickCommand) => void
  onMenuOpen: () => void
  onRunCommand: (entry: HostedTerminalQuickCommand) => void
  /** Opens on mount; the shortcut host mounts this menu only when the shortcut fires. */
  initialOpen?: boolean
  initialFocusOrigin?: HTMLElement | null
  onOpenStateChange?: (open: boolean) => void
}

export function TabBarQuickCommandsMenu({
  isFocused,
  repoCommands,
  globalCommands,
  mostRecent,
  addHosts,
  hostLoadFailed,
  hostOwnershipPending,
  onAddCommand,
  onDeleteCommand,
  onEditCommand,
  onMenuOpen,
  onRunCommand,
  initialOpen = false,
  initialFocusOrigin,
  onOpenStateChange
}: TabBarQuickCommandsMenuProps): React.JSX.Element {
  const [menuOpen, setMenuOpen] = useState(initialOpen)
  const hasOpenedMenu = useLatchedOpen(menuOpen)
  const focusBeforeOpenRef = useRef<HTMLElement | null>(null)
  const interactedOutsideRef = useRef(false)
  const handleOpenChange = useCallback(
    (next: boolean) => {
      setMenuOpen(next)
      onOpenStateChange?.(next)
      if (next) {
        focusBeforeOpenRef.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null
        interactedOutsideRef.current = false
        onMenuOpen()
      }
    },
    [onMenuOpen, onOpenStateChange]
  )
  const closeMenu = useCallback((): void => {
    handleOpenChange(false)
  }, [handleOpenChange])
  useTabBarQuickCommandsShortcut({ isFocused, menuOpen, onOpenChange: handleOpenChange })
  const initialOpenRef = useRef(initialOpen)
  useEffect(() => {
    // Why: a shortcut-mounted menu opens on its first render, so capture focus and refresh hosts once here.
    if (initialOpenRef.current) {
      initialOpenRef.current = false
      focusBeforeOpenRef.current =
        initialFocusOrigin ??
        (document.activeElement instanceof HTMLElement ? document.activeElement : null)
      onMenuOpen()
    }
  }, [initialFocusOrigin, onMenuOpen])
  const runAndClose = useCallback(
    (entry: HostedTerminalQuickCommand): void => {
      closeMenu()
      onRunCommand(entry)
    },
    [closeMenu, onRunCommand]
  )

  return (
    <Popover open={menuOpen} onOpenChange={handleOpenChange}>
      <PopoverAnchor asChild>
        <span aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0" />
      </PopoverAnchor>
      {hasOpenedMenu ? (
        <React.Suspense fallback={null}>
          <LazyTabBarQuickCommandsMenuContent
            isFocused={isFocused}
            menuOpen={menuOpen}
            repoCommands={repoCommands}
            globalCommands={globalCommands}
            mostRecent={mostRecent}
            addHosts={addHosts}
            hostLoadFailed={hostLoadFailed}
            hostOwnershipPending={hostOwnershipPending}
            focusBeforeOpenRef={focusBeforeOpenRef}
            interactedOutsideRef={interactedOutsideRef}
            onCloseMenu={closeMenu}
            onRunAndClose={runAndClose}
            onAddCommand={onAddCommand}
            onEditCommand={onEditCommand}
            onDeleteCommand={onDeleteCommand}
          />
        </React.Suspense>
      ) : null}
    </Popover>
  )
}
