import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockCreateTab = vi.fn()
const mockCreateEmptySplitGroup = vi.fn()
const mockCloseEmptyGroup = vi.fn()
function queuedStartups() {
  return mockCreateTab.mock.calls.flatMap((call) => call[3]?.pendingStartup ?? [])
}
const mockSetActiveTabType = vi.fn()
const mockSetTabBarOrder = vi.fn()
const runtimeMocks = vi.hoisted(() => ({
  createWebRuntimeSessionTerminalWithIdentity: vi.fn(),
  getExecutionHostIdForWorktree: vi.fn(() => 'local'),
  runtimeEnvironmentIdOrLocalUnlessTwin: vi.fn<() => string | null>(() => null),
  updateChatSidebar: vi.fn(),
  isWebRuntimeSessionActive: vi.fn(() => false)
}))

const mockState = {
  createTab: mockCreateTab,
  createEmptySplitGroup: mockCreateEmptySplitGroup,
  closeEmptyGroup: mockCloseEmptyGroup,
  setActiveTabType: mockSetActiveTabType,
  setTabBarOrder: mockSetTabBarOrder,
  tabsByWorktree: {} as Record<string, { id: string }[]>,
  openFiles: [] as { id: string; worktreeId: string }[],
  browserTabsByWorktree: {} as Record<string, { id: string }[]>,
  tabBarOrderByWorktree: {} as Record<string, string[]>
}

vi.mock('@/store', () => ({
  useAppStore: {
    getState: () => mockState
  }
}))

vi.mock('@/lib/workspace/tabs/order/reconcile-tab-order', () => ({
  reconcileTabOrder: (
    _current: string[] | undefined,
    terminalIds: string[],
    editorIds: string[],
    browserIds: string[]
  ) => [...terminalIds, ...editorIds, ...browserIds]
}))

vi.mock('../diagnostics/telemetry/telemetry', () => ({
  tuiAgentToAgentKind: (agent: string) => agent
}))

vi.mock('./workspace/ownership/worktree-runtime-owner', () => ({
  getExecutionHostIdForWorktree: runtimeMocks.getExecutionHostIdForWorktree,
  runtimeEnvironmentIdOrLocalUnlessTwin: runtimeMocks.runtimeEnvironmentIdOrLocalUnlessTwin
}))

vi.mock('@/runtime/hosted-terminals/creation/web-runtime-terminal-creation', () => ({
  createWebRuntimeSessionTerminalWithIdentity:
    runtimeMocks.createWebRuntimeSessionTerminalWithIdentity
}))
vi.mock('../runtime/web-session-tabs-sync/identity/web-runtime-session-environment', () => ({
  isWebRuntimeSessionActive: runtimeMocks.isWebRuntimeSessionActive
}))
vi.mock('@/components/sidebar/chat-sidebar-preferences', () => ({
  updateChatSidebar: runtimeMocks.updateChatSidebar
}))

import { launchAiVaultSessionInNewTab } from './agent-session/resume/history/launch-ai-vault-session'

describe('launchAiVaultSessionInNewTab', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    runtimeMocks.runtimeEnvironmentIdOrLocalUnlessTwin.mockReturnValue(null)
    runtimeMocks.isWebRuntimeSessionActive.mockReturnValue(false)
    runtimeMocks.createWebRuntimeSessionTerminalWithIdentity.mockResolvedValue({
      outcome: { status: 'created' },
      hostTabId: 'runtime-tab::leaf'
    })
    runtimeMocks.getExecutionHostIdForWorktree.mockReturnValue('local')
    runtimeMocks.updateChatSidebar.mockResolvedValue(undefined)
    mockState.tabsByWorktree = {}
    mockState.openFiles = []
    mockState.browserTabsByWorktree = {}
    mockState.tabBarOrderByWorktree = {}
    mockCreateTab.mockImplementation((worktreeId: string) => {
      const tab = { id: `tab-${(mockState.tabsByWorktree[worktreeId] ?? []).length + 1}` }
      mockState.tabsByWorktree[worktreeId] = [...(mockState.tabsByWorktree[worktreeId] ?? []), tab]
      return tab
    })
    mockCreateEmptySplitGroup.mockReturnValue('group-new')
  })

  it('creates a terminal in the requested tab group and queues the resume command', () => {
    const result = launchAiVaultSessionInNewTab({
      agent: 'claude',
      worktreeId: 'wt-1',
      targetGroupId: 'group-1',
      command: 'claude --resume session-1'
    })

    expect(mockCreateTab).toHaveBeenCalledWith('wt-1', 'group-1', undefined, {
      pendingStartup: {
        command: 'claude --resume session-1',
        telemetry: {
          agent_kind: 'claude',
          launch_source: 'sidebar',
          request_kind: 'resume'
        }
      }
    })
    // Why: a resume can target a worktree the user is not viewing (it is activated afterwards).
    expect(mockSetActiveTabType).toHaveBeenCalledExactlyOnceWith('terminal', 'wt-1')
    expect(mockSetTabBarOrder).toHaveBeenCalledWith('wt-1', ['tab-1'])
    expect(result).toEqual({ tabId: 'tab-1' })
    expect(runtimeMocks.updateChatSidebar.mock.calls[0]?.[0]({})).toEqual({
      userResumedTabs: ['["local","tab-1"]']
    })
  })

  it('queues configured resume startup details for agent history resumes', () => {
    launchAiVaultSessionInNewTab({
      agent: 'claude',
      worktreeId: 'wt-1',
      command: "claude '--dangerously-skip-permissions' '--effort' 'max' '--resume' 'session-1'",
      cwd: 'C:\\Users\\alice\\repo',
      env: { ANTHROPIC_BASE_URL: 'https://claude.example.test' },
      envToDelete: ['CODEX_HOME'],
      launchConfig: {
        agentCommand: "claude '--dangerously-skip-permissions' '--effort' 'max'",
        agentArgs: '--dangerously-skip-permissions --effort max',
        agentEnv: { ANTHROPIC_BASE_URL: 'https://claude.example.test' }
      },
      providerSession: { key: 'session_id', id: 'session-1' }
    })

    expect(mockCreateTab).toHaveBeenCalledWith('wt-1', undefined, undefined, {
      startupCwd: 'C:\\Users\\alice\\repo',
      pendingStartup: {
        command: "claude '--dangerously-skip-permissions' '--effort' 'max' '--resume' 'session-1'",
        env: { ANTHROPIC_BASE_URL: 'https://claude.example.test' },
        envToDelete: ['CODEX_HOME'],
        launchConfig: {
          agentCommand: "claude '--dangerously-skip-permissions' '--effort' 'max'",
          agentArgs: '--dangerously-skip-permissions --effort max',
          agentEnv: { ANTHROPIC_BASE_URL: 'https://claude.example.test' }
        },
        launchAgent: 'claude',
        resumeProviderSession: { key: 'session_id', id: 'session-1' },
        telemetry: {
          agent_kind: 'claude',
          launch_source: 'sidebar',
          request_kind: 'resume'
        }
      }
    })
  })

  it('creates a split group before launching when a split direction is provided', () => {
    launchAiVaultSessionInNewTab({
      agent: 'codex',
      worktreeId: 'wt-1',
      targetGroupId: 'group-1',
      splitDirection: 'right',
      command: 'codex resume session-2'
    })

    expect(mockCreateEmptySplitGroup).not.toHaveBeenCalled()
    expect(mockCreateTab).toHaveBeenCalledWith('wt-1', 'group-1', undefined, {
      split: { sourceGroupId: 'group-1', splitDirection: 'right' },
      pendingStartup: {
        command: 'codex resume session-2',
        telemetry: {
          agent_kind: 'codex',
          launch_source: 'sidebar',
          request_kind: 'resume'
        }
      }
    })
  })

  it('creates runtime-hosted resume terminals through the paired host', async () => {
    runtimeMocks.runtimeEnvironmentIdOrLocalUnlessTwin.mockReturnValue('env-1')
    runtimeMocks.getExecutionHostIdForWorktree.mockReturnValue('runtime:env-1')
    runtimeMocks.isWebRuntimeSessionActive.mockReturnValue(true)

    const result = launchAiVaultSessionInNewTab({
      agent: 'codex',
      worktreeId: 'wt-1',
      targetGroupId: 'group-1',
      command: "codex resume 'session-1'",
      env: { CODEX_PROFILE: 'runtime' },
      envToDelete: ['CODEX_HOME', 'ORCA_CODEX_HOME'],
      launchConfig: {
        agentCommand: 'codex',
        agentArgs: '',
        agentEnv: { CODEX_PROFILE: 'runtime' }
      },
      providerSession: { key: 'session_id', id: 'session-1' }
    })

    expect(result.tabId).toBeNull()
    expect(runtimeMocks.createWebRuntimeSessionTerminalWithIdentity).toHaveBeenCalledWith({
      worktreeId: 'wt-1',
      environmentId: 'env-1',
      targetGroupId: 'group-1',
      agentSessionKind: 'resume',
      launchAgent: 'codex',
      command: "codex resume 'session-1'",
      env: { CODEX_PROFILE: 'runtime' },
      envToDelete: ['CODEX_HOME', 'ORCA_CODEX_HOME'],
      launchConfig: {
        agentCommand: 'codex',
        agentArgs: '',
        agentEnv: { CODEX_PROFILE: 'runtime' }
      },
      providerSession: { key: 'session_id', id: 'session-1' },
      agentArgs: '',
      activate: true
    })
    expect(mockCreateTab).not.toHaveBeenCalled()
    expect(queuedStartups()).toEqual([])

    if (result.tabId === null) {
      await expect(result.runtimeLaunch).resolves.toEqual({ status: 'created' })
    }
    expect(mockSetActiveTabType).toHaveBeenCalledExactlyOnceWith('terminal', 'wt-1')
    expect(runtimeMocks.updateChatSidebar.mock.calls[0]?.[0]({})).toEqual({
      userResumedTabs: ['["runtime:env-1","web-terminal-runtime-tab"]']
    })
  })

  // #22791: a drop on a pane edge in a paired-runtime worktree opened a tab instead of a split.
  it('splits the pane before a runtime-hosted resume and targets the new group', async () => {
    runtimeMocks.runtimeEnvironmentIdOrLocalUnlessTwin.mockReturnValue('env-1')
    runtimeMocks.isWebRuntimeSessionActive.mockReturnValue(true)

    const result = launchAiVaultSessionInNewTab({
      agent: 'codex',
      worktreeId: 'wt-1',
      targetGroupId: 'group-1',
      splitDirection: 'right',
      command: 'codex resume session-2'
    })

    expect(mockCreateEmptySplitGroup).toHaveBeenCalledWith('wt-1', 'group-1', 'right')
    expect(runtimeMocks.createWebRuntimeSessionTerminalWithIdentity).toHaveBeenCalledWith(
      expect.objectContaining({ targetGroupId: 'group-new' })
    )
    if (result.tabId === null) {
      await result.runtimeLaunch
    }
    expect(mockCloseEmptyGroup).not.toHaveBeenCalled()
  })

  it('removes the still-empty split group when the runtime create does not succeed', async () => {
    runtimeMocks.runtimeEnvironmentIdOrLocalUnlessTwin.mockReturnValue('env-1')
    runtimeMocks.isWebRuntimeSessionActive.mockReturnValue(true)
    runtimeMocks.createWebRuntimeSessionTerminalWithIdentity.mockResolvedValue({
      outcome: { status: 'failed', message: 'refused' }
    })

    const result = launchAiVaultSessionInNewTab({
      agent: 'codex',
      worktreeId: 'wt-1',
      targetGroupId: 'group-1',
      splitDirection: 'right',
      command: 'codex resume session-2'
    })
    if (result.tabId === null) {
      await result.runtimeLaunch
    }

    expect(mockCloseEmptyGroup).toHaveBeenCalledWith('wt-1', 'group-new')
  })
})
