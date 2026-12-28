import { describe, expect, it } from 'vitest'
import { LOCAL_EXECUTION_HOST_ID, toSshExecutionHostId } from '../execution-host/execution-host'
import { loadWorkspaceLayout } from './persistence/workspace-layout-load'
import { localDesktopSession } from './persistence/workspace-layout-profile.test-fixture'
import { publishWorkspaceLayout } from './published-layout/workspace-layout-published'
import { nameBasedLoadContext } from './persistence/workspace-layout-minted-ids'
import { checkLayoutRoundTrip } from './persistence/workspace-layout-round-trip-check'
import { GIT_KEY, leaf } from './persistence/workspace-layout-session.test-fixture'

function published() {
  const { layout } = loadWorkspaceLayout(
    LOCAL_EXECUTION_HOST_ID,
    localDesktopSession(),
    nameBasedLoadContext()
  )
  return { layout, workspace: publishWorkspaceLayout(layout.workspaces[GIT_KEY]!, 'local') }
}

describe('publishWorkspaceLayout: the explicit published projection', () => {
  it('publishes tabs and panes in the one tab order, without runtime records or legacy bits', () => {
    const { workspace } = published()
    expect(workspace.groups).toEqual([
      { id: 'group-a', tabIds: ['tab-shell', 'tab-agent', 'editor:src/app.ts'] },
      { id: 'group-b', tabIds: ['browser-1', 'agent-session-1', 'tab-unbound'] }
    ])
    expect(workspace.tabs.map((tab) => tab.id)).toEqual([
      'tab-shell',
      'tab-agent',
      'editor:src/app.ts',
      'browser-1',
      'agent-session-1',
      'tab-unbound'
    ])
    const agent = workspace.tabs[1]!
    expect(agent).toMatchObject({ entityId: 'term-agent', customTitle: 'Agent', isPinned: true })
    expect(agent.terminal).toEqual({
      root: { type: 'leaf', leafId: leaf(3) },
      panes: [{ leafId: leaf(3), ptyId: `${GIT_KEY}@@aaaa0003` }],
      chatLeafId: leaf(3),
      defaultTitle: 'Terminal 2',
      launchAgent: 'claude'
    })
    // A tab's launch inputs are published, so a window mounting it starts the same shell.
    expect(workspace.tabs[5]!.terminal).toMatchObject({
      startupCwd: '/Users/dev/orca/src',
      shellOverride: 'zsh'
    })
    const json = JSON.stringify(workspace)
    for (const internal of [
      'incarnationId',
      'inc-3',
      'sleeping',
      'providerSession',
      'closedTerminalTabs',
      'terminalRowOwners',
      'topologyRevision',
      'dirtyDraftContent',
      'activeLeafId',
      'activeTabId'
    ]) {
      expect(json).not.toContain(internal)
    }
  })

  it('names the host that runs each tab: an editor tab its file owner, else the partition', () => {
    const { layout } = published()
    const git = layout.workspaces[GIT_KEY]!
    git.editorFiles = git.editorFiles!.map((file) => ({ ...file, externalSshTargetId: 'box' }))
    const tabs = publishWorkspaceLayout(git, 'local').tabs
    expect(tabs.find((tab) => tab.kind === 'editor')?.executionHostId).toBe(
      toSshExecutionHostId('box')
    )
    expect(tabs.find((tab) => tab.kind === 'terminal')?.executionHostId).toBe('local')
  })
})

describe('checkLayoutRoundTrip', () => {
  it('finds nothing in data today’s writers leave', () => {
    expect(checkLayoutRoundTrip(LOCAL_EXECUTION_HOST_ID, localDesktopSession())).toEqual({
      findings: [],
      firstLoadChanges: {}
    })
  })

  it('reports a session the Loader cannot read, without throwing', () => {
    const session = localDesktopSession()
    // A corrupt row, as an older build could leave.
    session.tabsByWorktree[GIT_KEY] = JSON.parse('[null]')
    expect(checkLayoutRoundTrip(LOCAL_EXECUTION_HOST_ID, session).findings).toEqual([
      { kind: 'threw', message: expect.any(String) }
    ])
  })

  it('preserves Agency title ownership and terminal workspace-move evidence', () => {
    const session = localDesktopSession()
    const row = session.tabsByWorktree[GIT_KEY]!.find((tab) => tab.id === 'term-agent')!
    row.sidebarTitleId = 'saved-chat-1'
    row.relocatedFromWorktreeIds = ['repo-a::old-path']
    row.workspaceMoveRevision = 3

    expect(checkLayoutRoundTrip(LOCAL_EXECUTION_HOST_ID, session)).toEqual({
      findings: [],
      firstLoadChanges: {}
    })
    const { layout } = loadWorkspaceLayout(LOCAL_EXECUTION_HOST_ID, session, nameBasedLoadContext())
    expect(
      publishWorkspaceLayout(layout.workspaces[GIT_KEY]!, LOCAL_EXECUTION_HOST_ID).tabs.find(
        (tab) => tab.entityId === 'term-agent'
      )?.terminal
    ).toMatchObject({
      sidebarTitleId: 'saved-chat-1',
      relocatedFromWorktreeIds: ['repo-a::old-path'],
      workspaceMoveRevision: 3
    })
  })
})
