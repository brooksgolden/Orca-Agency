import { useCallback, useRef, useState } from 'react'
import { TabBarQuickCommandsButton } from './TabBarQuickCommandsButton'
import { useTabBarQuickCommandsShortcut } from './tab-bar-quick-commands-shortcut'

type TabBarQuickCommandsShortcutHostProps = {
  worktreeId: string
  groupId: string
  isFocused: boolean
}

/**
 * Agency: the strip has no Quick Commands button, so this host owns the shortcut and the
 * app-menu toggle. It mounts the command catalog only while the menu or its editor is open,
 * which keeps idle strips free of host and command projection.
 */
export function TabBarQuickCommandsShortcutHost({
  worktreeId,
  groupId,
  isFocused
}: TabBarQuickCommandsShortcutHostProps): React.JSX.Element | null {
  const [active, setActive] = useState(false)
  // Why: the menu's search input focuses itself while mounting, so the origin is captured here first.
  const focusOrigin = useRef<HTMLElement | null>(null)
  const activate = useCallback((next: boolean) => {
    if (next) {
      focusOrigin.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null
      setActive(true)
    }
  }, [])
  const deactivate = useCallback(() => setActive(false), [])
  // While active, the mounted menu registers its own toggle, so this listener steps aside.
  useTabBarQuickCommandsShortcut({
    isFocused: isFocused && !active,
    menuOpen: false,
    onOpenChange: activate
  })
  if (!active) {
    return null
  }
  return (
    <TabBarQuickCommandsButton
      worktreeId={worktreeId}
      groupId={groupId}
      isFocused={isFocused}
      initialMenuOpen
      initialFocusOrigin={focusOrigin.current}
      onIdle={deactivate}
    />
  )
}
