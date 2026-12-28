// Cold-restore resume command building: the quoting an agent resume gets on each shell, and the
// refusals that must leave a pane on a plain shell instead of resuming the wrong conversation.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConnectPanePtySession } from '../connect-pane-pty-session'
import { bindBuildColdRestoreAgentResumeStartup } from './cold-restore-resume-startup'

const env = vi.hoisted(() => ({
  platform: 'win32' as NodeJS.Platform,
  state: {} as Record<string, unknown>
}))

vi.mock('@/store/index', () => ({
  useAppStore: { getState: () => env.state }
}))

vi.mock('@/lib/workspace/creation/new-workspace', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  get CLIENT_PLATFORM() {
    return env.platform
  }
}))

const WORKTREE_ID = 'repo1::C:/tmp/wt-1'
const TAB_ID = 'tab-1'
const LEAF_ID = '22222222-2222-4222-8222-222222222222'
const PANE_KEY = `${TAB_ID}:${LEAF_ID}`
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

// Current agent launch recipe: Codex starts with the update check off and the cwd-resume flag.
const CMD_CODEX_WINDOWS_DOUBLE =
  'codex --no-alt-screen "-c" "check_for_update_on_startup=false" "-c" "tui.resume_cwd=current" "resume" "codex-session-1"'
const CMD_CODEX_POWERSHELL =
  "codex --no-alt-screen '-c' 'check_for_update_on_startup=false' '-c' 'tui.resume_cwd=current' 'resume' 'codex-session-1'"
const CMD_CODEX_WSL_APOSTROPHE =
  "codex '-c' 'disable_paste_burst=true' '-c' 'check_for_update_on_startup=false' '-c' 'tui.resume_cwd=current' 'resume' 'codex-session-1'\"'\"'s'"

const SAVED_CODEX_ID = 'original-conversation'
const SAVED_CODEX_TAB = {
  id: TAB_ID,
  ptyId: null,
  aiVaultTitle: { agent: 'codex', sessionId: SAVED_CODEX_ID, title: 'Import extensions' }
}
const SAVED_CODEX_CHAT_SIDEBAR = {
  sessions: {
    [JSON.stringify(['local', 'codex', SAVED_CODEX_ID])]: {
      worktreeId: WORKTREE_ID,
      snapshot: {
        executionHostId: 'local',
        agent: 'codex',
        sessionId: SAVED_CODEX_ID,
        title: 'Import extensions',
        cwd: 'C:\\tmp\\wt-1',
        filePath: `C:\\Users\\Example\\.codex\\sessions\\2026\\09\\26\\rollout-${SAVED_CODEX_ID}.jsonl`,
        codexHome: null,
        createdAt: null,
        updatedAt: null,
        modifiedAt: '2026-09-26T00:00:00Z'
      }
    }
  }
}

function baseState(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    agentStatusByPaneKey: new Map(),
    agentLaunchConfigByPaneKey: {},
    getAgentLaunchConfigForStatusEntry: () => undefined,
    settings: { terminalWindowsShell: undefined, agentCmdOverrides: {}, chatSidebar: undefined },
    tabsByWorktree: { [WORKTREE_ID]: [{ id: TAB_ID, ptyId: null }] },
    ptyIdsByTabId: {},
    terminalLayoutsByTabId: {},
    sleepingAgentSessionsByPaneKey: {},
    repos: [],
    worktreesByRepo: {},
    folderWorkspaces: [],
    projectGroups: [],
    sshConnectionStates: new Map(),
    sshStateByEnvironment: new Map(),
    ...overrides
  }
}

type SessionOverrides = Partial<{
  worktreePath: string
  shellOverride: string
  pendingStartupCommand: string
  projectRuntime: unknown
}>

function makeSession(overrides: SessionOverrides = {}): ConnectPanePtySession {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the builder reads only the pane identity, worktree, shell, manager and transport fields set here.
  const session = {
    cacheKey: PANE_KEY,
    executionHostId: 'local',
    deps: { worktreeId: WORKTREE_ID, tabId: TAB_ID },
    worktree: { path: overrides.worktreePath ?? 'C:\\tmp\\wt-1' },
    projectRuntime: overrides.projectRuntime,
    shellOverride: overrides.shellOverride,
    pendingStartupCommand: overrides.pendingStartupCommand,
    paneStartup: null,
    manager: { getPanes: () => [{ id: 1 }] },
    transport: { getRuntimeEnvironmentId: () => null },
    getSleepingRecordForPane: (state: {
      sleepingAgentSessionsByPaneKey: Record<string, unknown>
    }) => {
      const record = state.sleepingAgentSessionsByPaneKey[PANE_KEY]
      return record ? { paneKey: PANE_KEY, record } : undefined
    }
  } as unknown as ConnectPanePtySession
  bindBuildColdRestoreAgentResumeStartup(session)
  return session
}

const SLEEPING_CODEX = {
  paneKey: PANE_KEY,
  tabId: TAB_ID,
  worktreeId: WORKTREE_ID,
  agent: 'codex',
  providerSession: { key: 'session_id', id: 'codex-session-1' },
  prompt: 'finish the task',
  state: 'done',
  origin: 'worktree-sleep',
  capturedAt: 1,
  updatedAt: 1
}

function liveCodexEntry(sessionId: string, state: 'working' | 'done' = 'working') {
  return {
    state,
    prompt: 'finish the task',
    agentType: 'codex',
    paneKey: PANE_KEY,
    updatedAt: 1,
    stateStartedAt: 1,
    stateHistory: [],
    providerSession: { key: 'session_id', id: sessionId }
  }
}

describe('cold-restore agent resume command', () => {
  beforeEach(() => {
    env.platform = 'win32'
    env.state = baseState({
      sleepingAgentSessionsByPaneKey: { [PANE_KEY]: SLEEPING_CODEX }
    })
  })

  it('quotes a cold-restore resume for a cmd.exe Windows tab with double quotes', () => {
    env.state = baseState({
      settings: { terminalWindowsShell: 'cmd.exe', agentCmdOverrides: {} },
      sleepingAgentSessionsByPaneKey: { [PANE_KEY]: SLEEPING_CODEX }
    })
    const startup = makeSession().buildColdRestoreAgentResumeStartup()
    expect(startup?.command).toBe(CMD_CODEX_WINDOWS_DOUBLE)
    expect(startup?.resumeProviderSession).toEqual({ key: 'session_id', id: 'codex-session-1' })
    expect(startup?.env.ORCA_AGENT_LAUNCH_TOKEN).toMatch(UUID_RE)
  })

  it('prefers the tab shell override over the global Windows shell', () => {
    env.state = baseState({
      settings: { terminalWindowsShell: 'powershell.exe', agentCmdOverrides: {} },
      sleepingAgentSessionsByPaneKey: { [PANE_KEY]: SLEEPING_CODEX }
    })
    const startup = makeSession({ shellOverride: 'cmd.exe' }).buildColdRestoreAgentResumeStartup()
    expect(startup?.command).toBe(CMD_CODEX_WINDOWS_DOUBLE)
  })

  it('keeps PowerShell single quotes for a cold-restore resume on a PowerShell Windows tab', () => {
    env.state = baseState({
      settings: { terminalWindowsShell: 'powershell.exe', agentCmdOverrides: {} },
      sleepingAgentSessionsByPaneKey: { [PANE_KEY]: SLEEPING_CODEX }
    })
    const startup = makeSession().buildColdRestoreAgentResumeStartup()
    expect(startup?.command).toBe(CMD_CODEX_POWERSHELL)
  })

  it('uses POSIX quoting with an escaped apostrophe for a Windows-path WSL project', () => {
    env.state = baseState({
      agentStatusByPaneKey: new Map([[PANE_KEY, liveCodexEntry("codex-session-1's")]])
    })
    const startup = makeSession({
      projectRuntime: { status: 'resolved', runtime: { kind: 'wsl', distro: 'Ubuntu' } }
    }).buildColdRestoreAgentResumeStartup()
    expect(startup?.command).toBe(CMD_CODEX_WSL_APOSTROPHE)
    expect(startup?.resumeProviderSession).toEqual({
      key: 'session_id',
      id: "codex-session-1's"
    })
  })

  it.each([
    { origin: 'quit', state: 'working', restoreOnTabOpenOnly: undefined },
    { origin: 'worktree-sleep', state: 'working', restoreOnTabOpenOnly: undefined },
    { origin: 'worktree-sleep', state: 'done', restoreOnTabOpenOnly: true }
  ] as const)(
    'builds the cold-restore resume from a $origin $state sleeping record',
    ({ origin, state, restoreOnTabOpenOnly }) => {
      env.state = baseState({
        settings: { terminalWindowsShell: 'powershell.exe', agentCmdOverrides: {} },
        sleepingAgentSessionsByPaneKey: {
          [PANE_KEY]: { ...SLEEPING_CODEX, origin, state, restoreOnTabOpenOnly }
        }
      })
      const startup = makeSession().buildColdRestoreAgentResumeStartup()
      expect(startup?.command).toBe(CMD_CODEX_POWERSHELL)
      expect(startup?.resumeProviderSession).toEqual({ key: 'session_id', id: 'codex-session-1' })
      expect(startup?.env.ORCA_AGENT_LAUNCH_TOKEN).toMatch(UUID_RE)
    }
  )

  it('refuses to build a resume when the pane has an explicit startup command', () => {
    const startup = makeSession({
      pendingStartupCommand: 'codex resume explicit'
    }).buildColdRestoreAgentResumeStartup()
    expect(startup).toBeNull()
  })

  it('resumes the saved identity when no newer live conversation supersedes it (control)', () => {
    env.state = baseState({
      tabsByWorktree: { [WORKTREE_ID]: [SAVED_CODEX_TAB] },
      settings: {
        terminalWindowsShell: 'cmd.exe',
        agentCmdOverrides: {},
        chatSidebar: SAVED_CODEX_CHAT_SIDEBAR
      },
      agentStatusByPaneKey: new Map([[PANE_KEY, liveCodexEntry(SAVED_CODEX_ID, 'done')]])
    })
    const startup = makeSession().buildColdRestoreAgentResumeStartup()
    expect(startup?.command).toContain('"resume" "original-conversation"')
    expect(startup?.resumeProviderSession).toMatchObject({
      key: 'session_id',
      id: SAVED_CODEX_ID
    })
  })

  it('refuses a saved identity when a newer live conversation supersedes it', () => {
    env.state = baseState({
      tabsByWorktree: { [WORKTREE_ID]: [SAVED_CODEX_TAB] },
      settings: {
        terminalWindowsShell: 'cmd.exe',
        agentCmdOverrides: {},
        chatSidebar: SAVED_CODEX_CHAT_SIDEBAR
      },
      agentStatusByPaneKey: new Map([[PANE_KEY, liveCodexEntry('newer-conversation', 'done')]])
    })
    const startup = makeSession().buildColdRestoreAgentResumeStartup()
    expect(startup).toBeNull()
  })
})
