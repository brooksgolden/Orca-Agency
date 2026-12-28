import { acceptedAgentStatuses } from '@/store/slices/agent-status/status-ownership/accepted-agent-statuses'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentStatusEntry } from '../../../shared/agent-status/contracts/agent-status-types'
import { useAppStore } from '@/store'
import { makePaneKey } from '../../../shared/workspace-layout/stable-pane-id'
import type { ProjectExecutionRuntimeResolution } from '../../../shared/execution-host/project-execution-runtime'
import type * as localPreflightContext from '@/runtime/hosts/preflight/local-preflight-context'
import { buildPaneAccountRestartStartup } from './agent-session/accounts/agent-account-restart-startup'

// Why: the Codex pane restart now lives in the stable agent-account module; this keeps Agency's cases on it.
const buildCodexAccountRestartStartup = (args: {
  tabId: string
  leafId: string
  worktreeId: string
  shellOverride?: string
}) => {
  const startup = buildPaneAccountRestartStartup('codex', args)
  expect(startup).not.toBeNull()
  if (!startup) {
    throw new Error('Codex account restart must always have a startup')
  }
  return startup
}
import { chatState, chatTab, chatWorktree } from '@/components/sidebar/chat-sidebar-test-fixtures'

let projectRuntimeContext: ProjectExecutionRuntimeResolution | undefined

vi.mock('../runtime/hosts/preflight/local-preflight-context', async (importOriginal) => ({
  ...(await importOriginal<typeof localPreflightContext>()),
  getLocalProjectExecutionRuntimeContext: () => projectRuntimeContext
}))

const TAB_ID = 'tab-1'
const LEAF_ID = '0195f2ce-1111-4000-8000-000000000001'
const WORKTREE_ID = 'wt1'
const SESSION_ID = '01a006a6-1d07-70a1-bad5-f9110d5845c0'

function seedAgentStatus(entry: Partial<AgentStatusEntry> | null): void {
  const paneKey = makePaneKey(TAB_ID, LEAF_ID)
  useAppStore.setState({
    agentStatusByPaneKey: acceptedAgentStatuses(
      Object.entries(
        entry
          ? {
              [paneKey]: {
                paneKey,
                tabId: TAB_ID,
                state: 'done',
                prompt: '',
                updatedAt: 1,
                stateStartedAt: 1,
                stateHistory: [],
                agentType: 'codex',
                ...entry
              }
            }
          : {}
      )
    ),
    agentLaunchConfigByPaneKey: {},
    sleepingAgentSessionsByPaneKey: {}
  })
}

const build = (): ReturnType<typeof buildCodexAccountRestartStartup> =>
  buildCodexAccountRestartStartup({ tabId: TAB_ID, leafId: LEAF_ID, worktreeId: WORKTREE_ID })

describe('buildCodexAccountRestartStartup', () => {
  beforeEach(() => {
    seedAgentStatus(null)
    projectRuntimeContext = undefined
  })

  it('names the session so the relaunch continues the conversation', () => {
    seedAgentStatus({
      agentType: 'codex',
      state: 'done',
      providerSession: { key: 'session_id', id: SESSION_ID }
    })

    const startup = build()

    expect(startup.command).toContain('resume')
    expect(startup.command).toContain(SESSION_ID)
    expect(startup.resumeProviderSession?.id).toBe(SESSION_ID)
  })

  it('keeps the account-switch marks that make main repin the launch home', () => {
    seedAgentStatus({
      agentType: 'codex',
      state: 'done',
      providerSession: { key: 'session_id', id: SESSION_ID }
    })

    const startup = build()

    expect(startup.launchAgent).toBe('codex')
    expect(startup.startupCommandDelivery).toBe('shell-ready')
  })

  it('falls back to a bare relaunch when the pane has no Codex session to name', () => {
    const startup = build()

    expect(startup.command).toBe("codex '-c' 'disable_paste_burst=true'")
    expect(startup.resumeProviderSession).toBeUndefined()
  })

  it('uses the persisted record when the live status entry is gone', () => {
    seedAgentStatus(null)
    useAppStore.setState({
      sleepingAgentSessionsByPaneKey: {
        [makePaneKey(TAB_ID, LEAF_ID)]: {
          paneKey: makePaneKey(TAB_ID, LEAF_ID),
          worktreeId: WORKTREE_ID,
          prompt: '',
          state: 'done',
          capturedAt: 1,
          updatedAt: 1,
          agent: 'codex',
          providerSession: { key: 'session_id', id: SESSION_ID }
        }
      }
    })

    const startup = build()

    expect(startup.command).toContain(SESSION_ID)
    expect(startup.resumeProviderSession?.id).toBe(SESSION_ID)
  })

  it('resumes a restored tab from its saved transcript when pane status is gone', () => {
    const previous = useAppStore.getState()
    const snapshot = {
      executionHostId: 'local' as const,
      agent: 'codex' as const,
      sessionId: SESSION_ID,
      filePath: `/home/user/.codex/sessions/2026/10/01/rollout-${SESSION_ID}.jsonl`,
      codexHome: '/home/user/.codex',
      cwd: '/clients/Acme',
      title: 'Restored conversation',
      createdAt: '2026-10-01T00:00:00Z',
      updatedAt: null,
      modifiedAt: '2026-10-01T01:00:00Z'
    }
    const fixture = chatState()
    useAppStore.setState({
      repos: fixture.repos,
      worktreesByRepo: { repo: [{ ...chatWorktree, id: WORKTREE_ID }] },
      tabsByWorktree: {
        [WORKTREE_ID]: [
          chatTab(TAB_ID, {
            worktreeId: WORKTREE_ID,
            aiVaultTitle: { agent: 'codex', sessionId: SESSION_ID, title: snapshot.title }
          })
        ]
      },
      settings: {
        ...previous.settings!,
        chatSidebar: {
          sessions: {
            [JSON.stringify(['local', 'codex', SESSION_ID])]: {
              worktreeId: WORKTREE_ID,
              snapshot
            }
          }
        }
      }
    })
    try {
      const startup = build()
      expect(startup.command).toContain(`'resume' '${SESSION_ID}'`)
      expect(startup.resumeProviderSession?.id).toBe(SESSION_ID)
    } finally {
      useAppStore.setState({
        repos: previous.repos,
        worktreesByRepo: previous.worktreesByRepo,
        tabsByWorktree: previous.tabsByWorktree,
        settings: previous.settings
      })
    }
  })

  it('keeps the bare relaunch for a resolved WSL runtime', () => {
    seedAgentStatus({
      agentType: 'codex',
      state: 'done',
      providerSession: { key: 'session_id', id: SESSION_ID }
    })
    projectRuntimeContext = {
      status: 'resolved',
      runtime: {
        kind: 'wsl',
        hostPlatform: 'wsl',
        projectId: 'project-1',
        distro: 'Ubuntu',
        reason: 'project-override',
        cacheKey: 'repo-1:wsl:Ubuntu'
      }
    }

    const startup = build()

    expect(startup.command).toBe("codex '-c' 'disable_paste_burst=true'")
    expect(startup.resumeProviderSession).toBeUndefined()
  })

  it('falls back when the pane is running another agent', () => {
    seedAgentStatus({
      agentType: 'claude',
      state: 'done',
      providerSession: { key: 'session_id', id: SESSION_ID }
    })

    expect(build().command).toBe("codex '-c' 'disable_paste_burst=true'")
  })
  it('does not resume another agent’s sleeping session when Codex has no session yet', () => {
    seedAgentStatus({ agentType: 'codex' })
    useAppStore.setState({
      sleepingAgentSessionsByPaneKey: {
        [makePaneKey(TAB_ID, LEAF_ID)]: {
          paneKey: makePaneKey(TAB_ID, LEAF_ID),
          worktreeId: WORKTREE_ID,
          prompt: '',
          state: 'done',
          capturedAt: 1,
          updatedAt: 1,
          agent: 'claude',
          providerSession: { key: 'session_id', id: SESSION_ID }
        }
      }
    })
    expect(build().resumeProviderSession).toBeUndefined()
  })
})
