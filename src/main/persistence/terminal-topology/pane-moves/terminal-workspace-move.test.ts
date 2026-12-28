// A live terminal dragged to another local folder moves in main's layout with its pane records (Agency cross-folder drag).

import { describe, expect, it } from 'vitest'
import {
  createAdversarialHarness,
  deterministicUuid,
  LOCAL_HOST,
  LOCAL_WS,
  REMOTE_HOST,
  REMOTE_WS,
  snapshotAll
} from '../../loading-store/profile-writing/durable-mutation-group-commit-adversarial.test-fixture'

const OTHER_WS = 'repo-local::/tmp/wt-local-2'

describe('terminal moves between local workspaces', () => {
  it('moves the tab, its pane records and its folder history in one command', async () => {
    const harness = await createAdversarialHarness()
    const { store } = harness
    const { tabId, leafId } = harness.seedTabs.localTab1
    await store.applyLayoutCommand(
      { type: 'renamePane', workspace: LOCAL_WS, tabId, leafId, title: 'kept title' },
      [LOCAL_HOST]
    )
    const otherTab = { tabId: 'other-tab', leafId: deterministicUuid(77) }
    await store.applyLayoutCommand(
      { type: 'createTerminalTab', workspace: OTHER_WS, ...otherTab },
      [LOCAL_HOST]
    )
    const groupId = harness.frames.layouts.get(OTHER_WS)!.groups[0].id

    const reply = await store.applyLayoutCommand(
      {
        type: 'moveTabToWorkspace',
        workspace: LOCAL_WS,
        toWorkspace: OTHER_WS,
        tabs: [{ tabId, newTabId: tabId, newEntityId: tabId, startupCwd: '/tmp/wt-local-1' }],
        groupId,
        index: 0
      },
      [LOCAL_HOST]
    )
    expect(reply).toMatchObject({ ok: true })
    await store.flushPendingOrThrowAsync()

    const session = store.getWorkspaceSession(LOCAL_HOST)
    expect(session.tabsByWorktree[LOCAL_WS].map((row) => row.id)).toEqual([
      harness.seedTabs.localTab2.tabId
    ])
    expect(session.tabsByWorktree[OTHER_WS].map((row) => row.id)).toEqual([tabId, otherTab.tabId])
    expect(session.tabsByWorktree[OTHER_WS][0]).toMatchObject({
      startupCwd: '/tmp/wt-local-1',
      workspaceMoveRevision: 1,
      relocatedFromWorktreeIds: [LOCAL_WS]
    })
    const frame = harness.frames.layouts.get(OTHER_WS)!
    expect(frame.groups[0].tabIds).toEqual([tabId, otherTab.tabId])
    const moved = frame.tabs.find((tab) => tab.id === tabId)
    expect(moved?.kind === 'terminal' && moved.terminal?.panes).toEqual([
      { leafId, title: 'kept title' }
    ])
    expect(harness.frames.layouts.get(LOCAL_WS)!.tabs.some((tab) => tab.id === tabId)).toBe(false)
    const disk = harness.readDiskState().workspaceSession!
    expect(disk.tabsByWorktree[LOCAL_WS].some((row) => row.id === tabId)).toBe(false)
    expect(disk.tabsByWorktree[OTHER_WS].some((row) => row.id === tabId)).toBe(true)
  })

  it('refuses to rekey a terminal', async () => {
    const harness = await createAdversarialHarness()
    const { tabId } = harness.seedTabs.localTab1
    await harness.store.applyLayoutCommand(
      { type: 'createTerminalTab', workspace: OTHER_WS, tabId: 'o', leafId: deterministicUuid(78) },
      [LOCAL_HOST]
    )
    const groupId = harness.frames.layouts.get(OTHER_WS)!.groups[0].id
    const reply = await harness.store.applyLayoutCommand(
      {
        type: 'moveTabToWorkspace',
        workspace: LOCAL_WS,
        toWorkspace: OTHER_WS,
        tabs: [{ tabId, newTabId: 'renamed', newEntityId: tabId }],
        groupId
      },
      [LOCAL_HOST]
    )
    expect(reply).toMatchObject({ ok: false, code: 'invalid_params' })
  })

  it('refuses to move a terminal to another execution host and leaves both partitions unchanged', async () => {
    const harness = await createAdversarialHarness()
    const { store } = harness
    const { tabId } = harness.seedTabs.localTab1
    const groupId = harness.frames.layouts.get(REMOTE_WS)!.groups[0].id
    const before = snapshotAll(harness)
    const reply = await store.moveTabToWorkspaceAcrossPartitions!(
      {
        type: 'moveTabToWorkspace',
        workspace: LOCAL_WS,
        toWorkspace: REMOTE_WS,
        tabs: [{ tabId, newTabId: tabId, newEntityId: tabId }],
        groupId
      },
      LOCAL_HOST,
      REMOTE_HOST
    )
    expect(reply).toMatchObject({ ok: false, code: 'invalid_params' })
    await store.flushPendingOrThrowAsync()
    expect(snapshotAll(harness)).toEqual(before)
  })
})
