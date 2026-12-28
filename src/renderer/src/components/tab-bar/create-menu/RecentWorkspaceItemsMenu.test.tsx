// @vitest-environment happy-dom

import { DndContext } from '@dnd-kit/core'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { setLocalRuntimeCapabilitiesForTests } from '@/runtime/hosts/capabilities/local-runtime-capabilities'
import { useAppStore } from '@/store'
import { TEST_REPO } from '@/store/repos/repo.test-fixture'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { RECENT_WORKSPACE_ITEMS_STORAGE_KEY } from '@/lib/recent-workspace-items/recent-workspace-items-model'
import type { ChatSidebarRow } from '@/components/sidebar/chat-sidebar-types'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import type { Tab, TabGroup } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import type { TerminalTab } from '../../../../../shared/workspace-layout/terminal-tab-types'
import TabBar from '../TabBar'
import { loadRecentAgentRows, resumeRecentAgentInGroup } from './recent-agents'

// Full mock: the real recent-agents module imports the app store, which this test does not need.
vi.mock('./recent-agents', () => ({
  loadRecentAgentRows: vi.fn(() => []),
  resumeRecentAgentInGroup: vi.fn()
}))

const noop = (): void => {}
const RECENT_FILE = {
  kind: 'file',
  filePath: '/repo/src/recent.ts',
  relativePath: 'src/recent.ts',
  language: 'typescript',
  runtimeEnvironmentId: null,
  externalSshTargetId: null,
  at: 5
}

function seedWorkspace() {
  const worktree = makeWorktree({ id: `${TEST_REPO.id}::/sample`, repoId: TEST_REPO.id })
  const groupId = 'group-1'
  const terminalId = 'term-1'
  const tabId = 'unified-term-1'
  const terminalTab: TerminalTab = {
    id: terminalId,
    worktreeId: worktree.id,
    ptyId: 'pty-1',
    title: 'Terminal',
    customTitle: null,
    color: null,
    sortOrder: 0,
    createdAt: 1
  }
  const unifiedTab: Tab = {
    id: tabId,
    entityId: terminalId,
    contentType: 'terminal',
    worktreeId: worktree.id,
    groupId,
    label: 'Terminal',
    customLabel: null,
    color: null,
    sortOrder: 0,
    createdAt: 1
  }
  const group: TabGroup = {
    id: groupId,
    worktreeId: worktree.id,
    activeTabId: tabId,
    tabOrder: [tabId]
  }
  useAppStore.setState({
    repos: [TEST_REPO],
    worktreesByRepo: { [TEST_REPO.id]: [worktree] },
    settings: { ...getDefaultSettings('/synthetic'), nativeChatProviders: {} },
    activeWorktreeId: worktree.id,
    activeGroupIdByWorktree: { [worktree.id]: groupId },
    groupsByWorktree: { [worktree.id]: [group] },
    tabsByWorktree: { [worktree.id]: [terminalTab] },
    unifiedTabsByWorktree: { [worktree.id]: [unifiedTab] },
    detectedAgentIds: ['claude', 'codex'],
    isDetectingAgents: false,
    ensureDetectedAgents: async () => ['claude', 'codex']
  })
  return { worktree, groupId, terminalId }
}

function TabBarHarness({
  worktreeId,
  groupId,
  terminalId
}: {
  worktreeId: string
  groupId: string
  terminalId: string
}) {
  const tabs = useAppStore((s) => s.tabsByWorktree[worktreeId]) ?? []
  return (
    <DndContext>
      <TooltipProvider>
        <TabBar
          tabs={tabs}
          activeTabId={terminalId}
          activeTabType="terminal"
          worktreeId={worktreeId}
          groupId={groupId}
          expandedPaneByTabId={{}}
          showAgentLaunchItems
          onActivate={noop}
          onClose={noop}
          onCloseOthers={noop}
          onCloseToRight={noop}
          onCloseToLeft={noop}
          onNewTerminalTab={noop}
          onNewBrowserTab={noop}
          onSetCustomTitle={noop}
          onSetTabColor={noop}
          onTogglePaneExpand={noop}
        />
      </TooltipProvider>
    </DndContext>
  )
}

async function openPlusMenu() {
  const trigger = screen.getByRole('button', { name: 'New tab' })
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false })
  fireEvent.click(trigger)
  return screen.findByRole('menu', {}, { timeout: 10_000 })
}

describe('TabBar + menu recent items', () => {
  let previousApi: typeof window.api | undefined

  beforeEach(() => {
    vi.clearAllMocks()
    previousApi = window.api
    Object.defineProperty(window, 'api', {
      configurable: true,
      writable: true,
      value: { ui: { setShortcutRecorderFocused: noop } }
    })
    setLocalRuntimeCapabilitiesForTests([])
    window.localStorage.clear()
    useAppStore.setState(useAppStore.getInitialState(), true)
  })

  afterEach(() => {
    cleanup()
    Object.defineProperty(window, 'api', { configurable: true, writable: true, value: previousApi })
    setLocalRuntimeCapabilitiesForTests(null)
    window.localStorage.clear()
    useAppStore.setState(useAppStore.getInitialState(), true)
  })

  it('shows Recent Files and Recent Agents above the agent rows and opens a file in the clicked pane', async () => {
    const { worktree, groupId, terminalId } = seedWorkspace()
    window.localStorage.setItem(
      RECENT_WORKSPACE_ITEMS_STORAGE_KEY,
      JSON.stringify({ version: 1, workspaces: { [worktree.id]: [RECENT_FILE] } })
    )
    const openFile = vi.fn(() => 'file-id')
    useAppStore.setState({ openFile } as never)
    render(<TabBarHarness worktreeId={worktree.id} groupId={groupId} terminalId={terminalId} />)

    const menu = await openPlusMenu()
    const recentFiles = within(menu).getByText('Recent Files')
    const recentAgents = within(menu).getByText('Recent Agents')
    const claude = within(menu).getByText('Claude')
    expect(
      recentFiles.compareDocumentPosition(claude) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(
      recentAgents.compareDocumentPosition(claude) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()

    fireEvent.keyDown(recentFiles.closest('[role="menuitem"]') as HTMLElement, {
      key: 'ArrowRight'
    })
    fireEvent.click(await screen.findByText('recent.ts'))

    expect(openFile).toHaveBeenCalledWith(
      expect.objectContaining({ filePath: RECENT_FILE.filePath, worktreeId: worktree.id }),
      { targetGroupId: groupId, placementWorkspaceId: worktree.id }
    )
  })

  it('resumes a recent agent as a tab in the clicked pane', async () => {
    const { worktree, groupId, terminalId } = seedWorkspace()
    const row = {
      id: 'chat-1',
      title: 'Fix the build',
      timestamp: 1,
      agentType: 'codex'
    } as unknown as ChatSidebarRow
    vi.mocked(loadRecentAgentRows).mockReturnValue([row])
    render(<TabBarHarness worktreeId={worktree.id} groupId={groupId} terminalId={terminalId} />)

    const menu = await openPlusMenu()
    const recentAgents = within(menu).getByText('Recent Agents')
    fireEvent.keyDown(recentAgents.closest('[role="menuitem"]') as HTMLElement, {
      key: 'ArrowRight'
    })
    fireEvent.click(await screen.findByText('Fix the build'))

    expect(resumeRecentAgentInGroup).toHaveBeenCalledWith(
      row,
      worktree.id,
      groupId,
      expect.any(Function)
    )
  })

  it('shows a disabled empty row when there is nothing to resume', async () => {
    const { worktree, groupId, terminalId } = seedWorkspace()
    vi.mocked(loadRecentAgentRows).mockReturnValue([])
    render(<TabBarHarness worktreeId={worktree.id} groupId={groupId} terminalId={terminalId} />)

    const menu = await openPlusMenu()
    const recentFiles = within(menu).getByText('Recent Files')
    fireEvent.keyDown(recentFiles.closest('[role="menuitem"]') as HTMLElement, {
      key: 'ArrowRight'
    })
    expect(await screen.findByText('No recent files')).toBeTruthy()
  })
})
