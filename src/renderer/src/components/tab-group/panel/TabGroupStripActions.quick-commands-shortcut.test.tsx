// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { installAppKeyboardRouter } from '@/lib/keyboard/app-keyboard-router'
import { getShortcutPlatform } from '@/lib/keyboard/shortcut-platform'
import { TOGGLE_QUICK_COMMANDS_MENU_EVENT } from '@/lib/terminal/quick-commands/quick-commands-menu-events'
import { useAppStore } from '@/store/index'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import { TabGroupStripActions } from './TabGroupStripActions'

function Strip({ isFocused }: { isFocused: boolean }) {
  return (
    <TooltipProvider>
      <ConfirmationDialogProvider>
        <TabGroupStripActions
          worktreeId="repo::/fixture"
          groupId="group-1"
          isFocused={isFocused}
          hasSplitGroups={false}
        />
      </ConfirmationDialogProvider>
    </TooltipProvider>
  )
}

describe('TabGroupStripActions Quick Commands shortcut', () => {
  const initialState = useAppStore.getState()

  beforeEach(() => {
    installAppKeyboardRouter(window)
    useAppStore.setState({
      activeView: 'terminal',
      repos: [{ id: 'repo', path: '/fixture', displayName: 'Fixture', badgeColor: '', addedAt: 0 }],
      settings: {
        ...getDefaultSettings('/fixture'),
        terminalQuickCommands: [
          {
            id: 'hello',
            label: 'Hello',
            command: 'echo hello',
            appendEnter: true,
            scope: { type: 'global' }
          }
        ]
      },
      keybindings: { 'tab.openQuickCommandsMenu': ['Mod+Shift+P'] }
    })
  })

  afterEach(() => {
    cleanup()
    useAppStore.setState(initialState, true)
  })

  it('opens and closes Quick Commands from the app-menu toggle with no strip button', async () => {
    const { container } = render(<Strip isFocused />)
    expect(container.querySelector('[data-quick-commands-trigger]')).toBeNull()
    expect(screen.queryByRole('dialog', { name: 'Quick Commands' })).toBeNull()

    act(() => {
      window.dispatchEvent(new CustomEvent(TOGGLE_QUICK_COMMANDS_MENU_EVENT))
    })
    await screen.findByRole('dialog', { name: 'Quick Commands' })

    act(() => {
      window.dispatchEvent(new CustomEvent(TOGGLE_QUICK_COMMANDS_MENU_EVENT))
    })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Quick Commands' })).toBeNull())

    // The keyboard shortcut reopens it once the catalog has unmounted again.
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

  it('shows the command button in the focused pane only when the setting is on', async () => {
    useAppStore.setState({
      settings: { ...useAppStore.getState().settings!, showPaneCommandButton: true }
    })
    const { rerender } = render(<Strip isFocused />)
    fireEvent.click(screen.getByRole('button', { name: 'Quick Commands' }))
    await screen.findByRole('dialog', { name: 'Quick Commands' })

    rerender(<Strip isFocused={false} />)
    expect(document.querySelector('[data-quick-commands-trigger]')).toBeNull()
  })

  it('returns focus to the terminal after each shortcut open, including the search menu', async () => {
    useAppStore.setState({
      settings: {
        ...useAppStore.getState().settings!,
        terminalQuickCommands: ['hello', 'bye'].map((id) => ({
          id,
          label: id,
          command: `echo ${id}`,
          appendEnter: true,
          scope: { type: 'global' as const }
        }))
      }
    })
    const terminalInput = document.createElement('textarea')
    document.body.append(terminalInput)
    try {
      render(<Strip isFocused />)
      // Twice: the second open mounts with the lazy content cached, where it focuses itself first.
      for (let round = 0; round < 2; round++) {
        terminalInput.focus()
        act(() => {
          window.dispatchEvent(new CustomEvent(TOGGLE_QUICK_COMMANDS_MENU_EVENT))
        })
        await screen.findByRole('dialog', { name: 'Quick Commands' })
        await waitFor(() => expect(document.activeElement).not.toBe(terminalInput))
        act(() => {
          window.dispatchEvent(new CustomEvent(TOGGLE_QUICK_COMMANDS_MENU_EVENT))
        })
        await waitFor(() =>
          expect(screen.queryByRole('dialog', { name: 'Quick Commands' })).toBeNull()
        )
        await waitFor(() => expect(document.activeElement).toBe(terminalInput))
      }
    } finally {
      terminalInput.remove()
    }
  })

  it('leaves the toggle to the focused group', () => {
    render(<Strip isFocused={false} />)
    act(() => window.dispatchEvent(new CustomEvent(TOGGLE_QUICK_COMMANDS_MENU_EVENT)))
    expect(screen.queryByRole('dialog', { name: 'Quick Commands' })).toBeNull()
  })
})
