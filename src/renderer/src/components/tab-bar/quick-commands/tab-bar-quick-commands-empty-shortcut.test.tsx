// @vitest-environment happy-dom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { installAppKeyboardRouter } from '@/lib/keyboard/app-keyboard-router'
import { getShortcutPlatform } from '@/lib/keyboard/shortcut-platform'
import { TOGGLE_QUICK_COMMANDS_MENU_EVENT } from '@/lib/terminal/quick-commands/quick-commands-menu-events'
import { useAppStore } from '@/store/index'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import { TabBarQuickCommandsButton } from './TabBarQuickCommandsButton'

const REMOTE_REPO_ID = 'remote-repo-1'
const REMOTE_WORKTREE_ID = `${REMOTE_REPO_ID}::/srv/remote-repo`
const GROUP_ID = 'group-remote-empty'

function EmptyRemoteHostHarness({ worktreeId = REMOTE_WORKTREE_ID }: { worktreeId?: string }) {
  return (
    <TooltipProvider>
      <ConfirmationDialogProvider>
        <TabBarQuickCommandsButton worktreeId={worktreeId} groupId={GROUP_ID} isFocused />
      </ConfirmationDialogProvider>
    </TooltipProvider>
  )
}

describe('TabBarQuickCommandsButton empty remote shortcut', () => {
  const initialState = useAppStore.getState()

  beforeEach(() => {
    installAppKeyboardRouter(window)
    useAppStore.setState({
      activeView: 'terminal',
      repos: [
        {
          id: REMOTE_REPO_ID,
          path: '/srv/remote-repo',
          displayName: 'remote-repo',
          badgeColor: '#3b82f6',
          addedAt: 0,
          kind: 'git',
          connectionId: 'remote-1'
        }
      ],
      settings: {
        ...getDefaultSettings('/tmp'),
        terminalQuickCommands: []
      },
      keybindings: {
        'tab.openQuickCommandsMenu': ['Mod+Shift+P']
      }
    })
  })

  afterEach(() => {
    cleanup()
    useAppStore.setState(initialState, true)
  })

  it('opens quick commands without a strip button when a remote workspace has no commands', async () => {
    const { container } = render(<EmptyRemoteHostHarness />)
    expect(container.querySelector('[data-quick-commands-trigger]')).toBeNull()
    expect(screen.queryByRole('dialog', { name: 'Quick Commands' })).toBeNull()

    // App-menu toggle event opens and closes the overflow menu.
    act(() => {
      window.dispatchEvent(new CustomEvent(TOGGLE_QUICK_COMMANDS_MENU_EVENT))
    })
    await screen.findByRole('dialog', { name: 'Quick Commands' })

    act(() => {
      window.dispatchEvent(new CustomEvent(TOGGLE_QUICK_COMMANDS_MENU_EVENT))
    })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Quick Commands' })).toBeNull())

    // Keyboard shortcut also opens the overflow menu in the empty remote state.
    const isMac = getShortcutPlatform() === 'darwin'
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'p',
          code: 'KeyP',
          metaKey: isMac,
          ctrlKey: !isMac,
          shiftKey: true,
          bubbles: true,
          cancelable: true
        })
      )
    })
    await screen.findByRole('dialog', { name: 'Quick Commands' })
  })

  it('does not offer a quick command menu without a repository', () => {
    const { container } = render(<EmptyRemoteHostHarness worktreeId="folder::/tmp/no-repo" />)
    expect(container.querySelector('[data-quick-commands-trigger]')).toBeNull()
    act(() => window.dispatchEvent(new CustomEvent(TOGGLE_QUICK_COMMANDS_MENU_EVENT)))
    expect(screen.queryByRole('dialog', { name: 'Quick Commands' })).toBeNull()
  })
})
