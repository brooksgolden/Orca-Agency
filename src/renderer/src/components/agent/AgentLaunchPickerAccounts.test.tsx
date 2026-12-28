// @vitest-environment happy-dom
import { act } from 'react'
import { getByRole, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { fetchProviderAccountsSnapshot } from '@/runtime/provider-accounts/observations/runtime-provider-accounts-client'
import { AgentLaunchPickerMenu } from './AgentLaunchPickerMenu'
import type { AgentPickerEntry } from '../../../../shared/agent-launch/picker/agent-launch-picker'

vi.mock('../../runtime/provider-accounts/observations/runtime-provider-accounts-client', () => ({
  fetchProviderAccountsSnapshot: vi.fn()
}))
vi.mock('../../lib/keyboard/useShortcutLabel', () => ({ useOptionalShortcutLabel: () => null }))

it('opens either of two Claude accounts from the new terminal submenu', async () => {
  const own: AgentPickerEntry = {
    agent: 'claude',
    label: 'Claude',
    rows: [{ agent: 'claude', kind: 'terminal' }],
    surfaces: ['chat', 'terminal'],
    defaultSurface: 'chat',
    terminal: {},
    structured: {},
    catalog: { origin: 'probe', fetchedAt: 1, models: [] }
  }
  const container = document.createElement('div')
  const root = createRoot(container)
  const launch = vi.fn()
  document.body.append(container)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const original = useAppStore.getState()
  const providerAccounts = vi.mocked(fetchProviderAccountsSnapshot)
  providerAccounts.mockResolvedValue({
    claude: {
      activeAccountId: 'team-test',
      systemDefaultEmail: 'personal@example.test',
      accounts: [
        {
          id: 'team-test',
          email: 'team@example.test',
          authMethod: 'subscription-oauth',
          createdAt: 1,
          updatedAt: 1,
          lastAuthenticatedAt: 1
        }
      ]
    },
    codex: { activeAccountId: null, accounts: [] },
    rateLimits: null
  })
  act(() =>
    useAppStore.setState({
      settings: {
        ...original.settings!,
        providerAccountNicknames: { 'claude:team-test': 'Firm plan' }
      }
    })
  )
  try {
    act(() =>
      root.render(
        <TooltipProvider>
          <DropdownMenu defaultOpen modal={false}>
            <DropdownMenuTrigger>New tab</DropdownMenuTrigger>
            <DropdownMenuContent>
              <AgentLaunchPickerMenu
                entries={[own]}
                runLaunch={launch}
                accountWorktreeId="wt-test"
              />
            </DropdownMenuContent>
          </DropdownMenu>
        </TooltipProvider>
      )
    )
    const user = userEvent.setup()
    const open = async () => {
      await user.click(getByRole(document.body, 'button', { name: 'Configure Claude' }))
    }
    await open()
    const chosen = await waitFor(() => getByRole(document.body, 'button', { name: 'Firm plan' }))
    await user.click(chosen)
    expect(launch).toHaveBeenLastCalledWith(
      expect.objectContaining({ agent: 'claude' }),
      expect.objectContaining({
        surface: 'terminal',
        providerAccount: { provider: 'claude', accountId: 'team-test', runtime: 'host' }
      }),
      own
    )
    await user.click(getByRole(document.body, 'button', { name: 'New tab' }))
    await open()
    const personal = await waitFor(() =>
      getByRole(document.body, 'button', { name: /personal@example.test/ })
    )
    await user.click(personal)
    expect(launch).toHaveBeenLastCalledWith(
      expect.objectContaining({ agent: 'claude' }),
      expect.objectContaining({
        surface: 'terminal',
        providerAccount: { provider: 'claude', accountId: null, runtime: 'host' }
      }),
      own
    )
  } finally {
    act(() => {
      root.unmount()
      useAppStore.setState({ settings: original.settings })
    })
    container.remove()
    vi.unstubAllGlobals()
  }
})
