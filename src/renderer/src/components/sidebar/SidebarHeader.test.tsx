// @vitest-environment happy-dom

import React, { act } from 'react'
import { createPortal } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SidebarHeader from './chrome/SidebarHeader'
import {
  SidebarActivityBadge,
  useSidebarActivitySummary
} from '@/components/activity/sidebar/sidebar-activity-badge'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const mocks = vi.hoisted(() => {
  const popoverContentProps: { current: Record<string, unknown> | null } = { current: null }
  const shortcutLabel: { current: string | null } = { current: '⌘N' }

  return {
    bucketCounts: { attention: 0, working: 0, done: 0, idle: 0 },
    openWorkspaceCreationComposerWithTourHandoff: vi.fn(),
    popoverContentProps,
    shortcutLabel,
    toast: vi.fn()
  }
})

type MockState = {
  repos: { id: string }[]
  groupBy: string
  sidebarBody: 'workspaces' | 'agents'
  sidebarWidth: number
  setSidebarBody: (body: 'workspaces' | 'agents') => void
  openModal: (modal: string, data?: unknown) => void
  updateSettings: (patch: Record<string, unknown>) => void
  activeContextualTourId: string | null
  settings?: {
    experimentalAgentDashboardPopout?: boolean
    agentsSidebarIntroShown?: boolean
    agentsSidebarMigratedFromExperimental?: boolean
    chatSidebar?: { view: 'chats' }
  }
  keybindings: Record<string, unknown>
}

let mockState: MockState

// Keyed hooks (useAppStoreKey) subscribe through subscribeKeys; these tests re-render after each
// mockState change, so the subscription is a no-op. Without these the hooks throw on mount.
vi.mock('@/store', () => {
  const useAppStore = (selector: (state: MockState) => unknown) => selector(mockState)
  useAppStore.getState = () => mockState
  useAppStore.getInitialState = () => mockState
  useAppStore.subscribe = () => () => {}
  useAppStore.subscribeKeys = () => () => {}
  return { useAppStore }
})

vi.mock('../dashboard/bucket-counts/useAgentBucketCounts', () => ({
  useAgentBucketCounts: () => mocks.bucketCounts
}))

vi.mock('./worktree-list/controls/SidebarWorkspaceOptionsMenu', () => ({
  default: () => <button aria-label="Workspace options" type="button" />
}))

vi.mock('./ChatSidebarOptions', () => ({
  ChatSidebarOptions: () => <button aria-label="Chat grouping and folder filters" type="button" />
}))

vi.mock('./worktree-list/controls/workspace-options-menu-items', () => ({
  useWorkspaceOptionsFilterBadge: () => ({
    hasAnyFilter: false,
    activeFilterCount: 0
  }),
  WorkspaceOptionsMenuItems: () => null
}))

vi.mock('../../lib/keyboard/useShortcutLabel', () => ({
  useShortcutLabel: () => '⌘N',
  formatOptionalPrimaryShortcutLabel: () => mocks.shortcutLabel.current
}))

vi.mock('@/components/ui/tooltip', () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  TooltipContent: ({ children }: { children: React.ReactNode }) => <>{children}</>
}))

vi.mock('../contextual-tours/workspace-creation-tour-handoff', () => ({
  openWorkspaceCreationComposerWithTourHandoff: mocks.openWorkspaceCreationComposerWithTourHandoff
}))

vi.mock('sonner', () => ({ toast: mocks.toast }))

// Expose open state directly to isolate this header test from Radix portals.
vi.mock('@/components/ui/popover', () => ({
  Popover: ({ children, open }: { children: React.ReactNode; open?: boolean }) => (
    <div data-intro-open={open ? '' : undefined}>{children}</div>
  ),
  PopoverAnchor: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  PopoverArrow: () => <div data-testid="popover-arrow" />,
  PopoverContent: ({ children, ...props }: { children: React.ReactNode }) => {
    mocks.popoverContentProps.current = props
    return <>{children}</>
  }
}))

let container: HTMLDivElement
let root: Root

function headerButton(label: string): HTMLButtonElement {
  const button = container.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)
  if (!button) {
    throw new Error(`Header button not rendered: ${label}`)
  }
  return button
}

function createButton(): HTMLButtonElement {
  return headerButton('New workspace')
}

// The count is not drawn by the header: the sidebar mounts SidebarActivityBadge into the bell's
// target span (see sidebar/index.tsx). This wrapper does the same so the summary is tested as shipped.
function HeaderWithActivityBadge(): React.JSX.Element {
  const [badgeSlot, setBadgeSlot] = React.useState<HTMLSpanElement | null>(null)
  const summary = useSidebarActivitySummary({
    attention: mocks.bucketCounts.attention,
    working: mocks.bucketCounts.working
  })
  return (
    <>
      <SidebarHeader onWorkspaceBoardMenuOpenChange={vi.fn()} activityBadgeTarget={setBadgeSlot} />
      {badgeSlot ? createPortal(<SidebarActivityBadge summary={summary} />, badgeSlot) : null}
    </>
  )
}

/** Text of the element the bell names in aria-describedby, which holds the activity summary. */
function describedSummary(button: HTMLButtonElement): string | null {
  const id = button.getAttribute('aria-describedby')
  return id ? (document.getElementById(id)?.textContent ?? null) : null
}

beforeEach(() => {
  mocks.bucketCounts = { attention: 0, working: 0, done: 0, idle: 0 }
  mocks.openWorkspaceCreationComposerWithTourHandoff.mockClear()
  mocks.toast.mockClear()
  mocks.shortcutLabel.current = '⌘N'
  mockState = {
    repos: [],
    groupBy: 'repo',
    sidebarBody: 'workspaces',
    sidebarWidth: 280,
    setSidebarBody: vi.fn(),
    openModal: vi.fn(),
    updateSettings: vi.fn(),
    activeContextualTourId: null,
    settings: {},
    keybindings: {}
  }
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

describe('SidebarHeader', () => {
  it.each(['workspaces', 'agents'] as const)(
    'prioritizes questions, then working, in the %s view',
    (sidebarBody) => {
      mockState.sidebarBody = sidebarBody
      const render = () => {
        act(() => root.render(<HeaderWithActivityBadge />))
        return headerButton(sidebarBody === 'agents' ? 'Turn off activity view' : 'View activity')
      }
      mocks.bucketCounts = { attention: 2, working: 5, done: 3, idle: 4 }
      let button = render()
      expect(describedSummary(button)).toBe('Needs You: 2')
      expect(button.querySelector('.bg-activity-bell-dot')).toBeTruthy()

      mocks.bucketCounts.attention = 0
      button = render()
      expect(describedSummary(button)).toBe('Working: 5')
      expect(button.querySelector('.bg-activity-bell-dot')).toBeTruthy()

      mocks.bucketCounts.working = 0
      button = render()
      expect(describedSummary(button)).toBe('')
      expect(button.querySelector('.bg-activity-bell-dot')).toBeNull()
    }
  )

  it.each([9, 12, 99, 100])('keeps the working count accessible at %s agents', (working) => {
    mocks.bucketCounts.working = working
    act(() => root.render(<HeaderWithActivityBadge />))
    const button = headerButton('View activity')
    // Upstream replaced the 99+ cap, idle zero and question icon with a single dot (#52389);
    // the exact count is announced in the summary text.
    expect(describedSummary(button)).toBe(`Working: ${working}`)
  })

  it('keeps New workspace clickable with zero projects, since the composer adds the first one', async () => {
    act(() => {
      root.render(<SidebarHeader onWorkspaceBoardMenuOpenChange={vi.fn()} />)
    })

    expect(createButton().disabled).toBe(false)

    await act(async () => {
      createButton().click()
    })

    expect(mocks.openWorkspaceCreationComposerWithTourHandoff).toHaveBeenCalledTimes(1)
  })

  it('reaches New workspace in one click and opens Add project as its menu trigger', async () => {
    act(() => {
      root.render(<SidebarHeader onWorkspaceBoardMenuOpenChange={vi.fn()} />)
    })

    expect(headerButton('New workspace')).toBeTruthy()
    // Add project is now the trigger of AddProjectMenu (DropdownMenuTrigger asChild), so the button itself carries the slot.
    expect(headerButton('Add project').getAttribute('data-slot')).toBe('dropdown-menu-trigger')

    await act(async () => {
      createButton().click()
    })

    expect(mocks.openWorkspaceCreationComposerWithTourHandoff).toHaveBeenCalledTimes(1)
  })

  it('keeps the create button rightmost so the frequent action stays where it was', () => {
    act(() => {
      root.render(<SidebarHeader onWorkspaceBoardMenuOpenChange={vi.fn()} />)
    })

    const labels = [...container.querySelectorAll<HTMLElement>('[aria-label]')]
      .map((node) => node.getAttribute('aria-label'))
      .filter((label): label is string => label === 'Add project' || label === 'New workspace')
    expect(labels).toEqual(['Add project', 'New workspace'])
  })

  it('orders Add project, options, activity bell, New workspace, with the options always visible', () => {
    act(() => {
      root.render(<SidebarHeader onWorkspaceBoardMenuOpenChange={vi.fn()} />)
    })

    const labels = [...container.querySelectorAll<HTMLElement>('[aria-label]')]
      .map((node) => node.getAttribute('aria-label'))
      .filter(
        (label): label is string =>
          label === 'Add project' ||
          label === 'Workspace options' ||
          label === 'View activity' ||
          label === 'New workspace'
      )
    expect(labels).toEqual(['Add project', 'Workspace options', 'View activity', 'New workspace'])

    // The options slot is a portal target and is always visible, so it carries no hover-only classes.
    const optionsSlot = headerButton('Workspace options').parentElement as HTMLElement
    expect(optionsSlot.className).not.toContain('can-hover:opacity-0')
    expect(optionsSlot.className).not.toContain('group-hover/sidebar-header')
    // Add project keeps its hover-only reveal.
    expect(headerButton('Add project').parentElement?.className).toContain('can-hover:opacity-0')
  })

  it('advertises the workspace shortcut on the create tooltip, and omits it when unassigned', () => {
    act(() => {
      root.render(<SidebarHeader onWorkspaceBoardMenuOpenChange={vi.fn()} />)
    })
    expect(container.textContent).toContain('⌘N')

    // The label is read from the store's keybindings, so unassigning it is a new keybindings object.
    mocks.shortcutLabel.current = null
    mockState.keybindings = {}
    // The mocked store never notifies, so a fresh mount stands in for the subscription.
    act(() => {
      root.render(<SidebarHeader key="unassigned" onWorkspaceBoardMenuOpenChange={vi.fn()} />)
    })
    expect(container.textContent).not.toContain('⌘N')
  })

  it('opens agent activity from the bell button', () => {
    act(() => {
      root.render(<SidebarHeader onWorkspaceBoardMenuOpenChange={vi.fn()} />)
    })

    const activityButton = container.querySelector<HTMLButtonElement>(
      '[aria-label="View activity"]'
    )
    expect(activityButton).toBeTruthy()

    act(() => {
      activityButton?.click()
    })

    expect(mockState.setSidebarBody).toHaveBeenCalledWith('agents')
  })

  it('shows the Agents introduction only for migrated users and never offers a hide action', async () => {
    mockState.settings = { agentsSidebarMigratedFromExperimental: true }
    await act(async () => {
      root.render(<SidebarHeader onWorkspaceBoardMenuOpenChange={vi.fn()} />)
    })

    expect(container.querySelector('[data-intro-open]')).toBeTruthy()
    // The intro body is a lazy chunk, so it appears once that chunk resolves.
    await vi.waitFor(() => {
      expect(container.textContent).toContain('Agents are easier to find')
    })
    expect(container.textContent).not.toContain('Hide Agents')

    mockState.settings = {}
    act(() => {
      root.render(<SidebarHeader onWorkspaceBoardMenuOpenChange={vi.fn()} />)
    })
    expect(container.querySelector('[data-intro-open]')).toBeNull()
  })

  it('turns off agent activity from the active bell button', () => {
    mockState.sidebarBody = 'agents'
    act(() => {
      root.render(<SidebarHeader onWorkspaceBoardMenuOpenChange={vi.fn()} />)
    })

    const activityButton = container.querySelector<HTMLButtonElement>(
      '[aria-label="Turn off activity view"]'
    )
    expect(activityButton?.getAttribute('aria-pressed')).toBe('true')

    act(() => {
      activityButton?.click()
    })

    expect(mockState.setSidebarBody).toHaveBeenCalledWith('workspaces')
  })

  it('uses the legacy title based on workspace grouping', () => {
    act(() => {
      root.render(<SidebarHeader onWorkspaceBoardMenuOpenChange={vi.fn()} />)
    })

    expect(container.querySelector('[data-sidebar-section-title="projects"]')?.textContent).toBe(
      'Projects'
    )

    mockState.groupBy = 'workspace-status'
    act(() => {
      root.render(<SidebarHeader onWorkspaceBoardMenuOpenChange={vi.fn()} />)
    })
    expect(container.querySelector('[data-sidebar-section-title="workspaces"]')?.textContent).toBe(
      'Workspaces'
    )
  })

  it('hides the options and Add project in the activity view, keeping the bell and New workspace', () => {
    mockState.sidebarBody = 'agents'
    act(() => {
      root.render(<SidebarHeader onWorkspaceBoardMenuOpenChange={vi.fn()} />)
    })

    expect(container.querySelector('[aria-label="Turn off activity view"]')).toBeTruthy()
    expect(container.querySelector('[aria-label="New workspace"]')).toBeTruthy()
    expect(container.querySelector('[aria-label="Workspace options"]')).toBeNull()
    expect(container.querySelector('[aria-label="Add project"]')).toBeNull()
  })

  it('shows chat grouping and filters in Chats while keeping workspace actions', () => {
    mockState.settings = { chatSidebar: { view: 'chats' } }
    act(() => {
      root.render(<SidebarHeader onWorkspaceBoardMenuOpenChange={vi.fn()} />)
    })

    expect(headerButton('Chat grouping and folder filters')).toBeTruthy()
    expect(container.querySelector('[aria-label="Workspace options"]')).toBeNull()
    expect(headerButton('Add project')).toBeTruthy()
    expect(headerButton('New workspace')).toBeTruthy()
  })

  it('keeps the activity bell and actions on one row at the default sidebar width', () => {
    act(() => {
      root.render(<SidebarHeader onWorkspaceBoardMenuOpenChange={vi.fn()} />)
    })

    const headerRow = container.querySelector('.mt-2')
    const headerClasses = new Set(headerRow?.className.split(/\s+/) ?? [])
    expect(headerClasses.has('flex-wrap')).toBe(false)
    expect(headerClasses.has('h-8')).toBe(true)
    expect(container.querySelector('[aria-label="View activity"]')).toBeTruthy()
    expect(container.querySelector('[aria-label="Add project"]')).toBeTruthy()
    expect(container.querySelector('[aria-label="New workspace"]')).toBeTruthy()
  })

  it('keeps the same actions on one row at compact width', async () => {
    mockState.sidebarWidth = 220
    act(() => {
      root.render(<SidebarHeader onWorkspaceBoardMenuOpenChange={vi.fn()} />)
    })

    expect(container.querySelector('[aria-label="Add project"]')).toBeTruthy()
    expect(container.querySelector('[aria-label="View activity"]')).toBeTruthy()
    expect(container.querySelector('[aria-label="New workspace"]')).toBeTruthy()
    expect(container.querySelector('[aria-label="Workspace options"]')).toBeTruthy()
    expect(container.querySelector('[aria-label="More workspace actions"]')).toBeNull()

    await act(async () => {
      createButton().click()
    })
    expect(mocks.openWorkspaceCreationComposerWithTourHandoff).toHaveBeenCalledTimes(1)
  })

  it('does not reset a persisted agents body before settings hydrate', () => {
    mockState.settings = undefined
    mockState.sidebarBody = 'agents'
    act(() => {
      root.render(<SidebarHeader onWorkspaceBoardMenuOpenChange={vi.fn()} />)
    })

    expect(mockState.setSidebarBody).not.toHaveBeenCalled()
  })

  it('does not expose the deprecated full Agents view in agents mode', () => {
    mockState.settings = { agentsSidebarIntroShown: true }
    mockState.sidebarBody = 'agents'
    act(() => {
      root.render(<SidebarHeader onWorkspaceBoardMenuOpenChange={vi.fn()} />)
    })

    expect(container.querySelector('[aria-label="Open full Agents view"]')).toBeNull()
  })
})
