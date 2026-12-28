import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestStore, seedStore } from '../testing/app-store-test-fixture'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import type * as LayoutApplySend from '@/runtime/workspace-layout/commands/layout-apply-send'

vi.mock('sonner', () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() } }))
type ReplyOutcome = 'accept' | 'refuse' | 'call_failed'
const layoutApply = vi.hoisted(() => ({
  mode: 'accept' as 'accept' | 'refuse' | 'dispatchFails',
  // Each held reply settles exactly once, in the order the test chooses, as real RPC replies arrive later.
  held: [] as { sourceId: string; settle: (outcome: ReplyOutcome) => void }[]
}))
// Why: main can still refuse a move the window drew; the window must put the tab back.
vi.mock('@/runtime/workspace-layout/commands/layout-apply-send', async (importOriginal) => {
  const actual = await importOriginal<typeof LayoutApplySend>()
  return {
    ...actual,
    sendLayoutApply: (...args: Parameters<typeof actual.sendLayoutApply>) => {
      if (layoutApply.mode === 'accept') {
        return actual.sendLayoutApply(...args)
      }
      if (layoutApply.mode === 'dispatchFails') {
        return false
      }
      const handlers = args[3]
      layoutApply.held.push({
        sourceId: args[1],
        settle: (outcome) => {
          if (outcome === 'accept') {
            handlers.apply(undefined as never, undefined as never)
          } else if (outcome === 'refuse') {
            handlers.refused?.('invalid_params')
          } else {
            handlers.refused?.('call_failed')
          }
        }
      })
      return true
    }
  }
})
const flushRefusals = (): void => {
  for (const held of layoutApply.held.splice(0)) {
    held.settle('refuse')
  }
}
const settleSource = (sourceId: string, outcome: ReplyOutcome): void => {
  const index = layoutApply.held.findIndex((held) => held.sourceId === sourceId)
  const [held] = layoutApply.held.splice(index, 1)
  held.settle(outcome)
}
vi.stubGlobal('window', {
  ...globalThis.window,
  api: { worktrees: { updateMeta: vi.fn().mockResolvedValue({}) }, ui: { set: vi.fn() } }
})

describe('moving a live chat out of its workspace', () => {
  let store: ReturnType<typeof createTestStore>
  const source = 'source',
    target = 'target'
  beforeEach(() => {
    store = createTestStore()
    seedStore(store, {
      worktreesByRepo: {
        repo1: [source, target].map((id) => makeWorktree({ id, repoId: 'repo1', hostId: 'local' }))
      }
    })
    store.getState().ensureWorktreeRootGroup(target)
    layoutApply.mode = 'accept'
    layoutApply.held = []
  })

  it('puts the tab back in its folder when main refuses the move', () => {
    const tab = store.getState().createTab(source)
    const sibling = store.getState().createTab(source)
    const unified = store
      .getState()
      .unifiedTabsByWorktree[source].find((item) => item.entityId === tab.id)!
    layoutApply.mode = 'refuse'
    expect(store.getState().moveTerminalTabToWorkspace(unified.id, target)).toBe(true)
    flushRefusals()
    const after = store.getState()
    expect(after.tabsByWorktree[target] ?? []).toEqual([])
    expect(after.unifiedTabsByWorktree[target] ?? []).toEqual([])
    expect(after.tabsByWorktree[source].map((item) => item.id).sort()).toEqual(
      [tab.id, sibling.id].sort()
    )
    expect(after.unifiedTabsByWorktree[source].map((item) => item.id)).toContain(unified.id)
  })

  it("never draws a terminal moving into a teammate's own workspace, which main refuses", () => {
    const person = 'person:source:bot:account'
    store.setState({
      worktreesByRepo: {
        repo1: [source, target, person].map((id) =>
          makeWorktree({ id, repoId: 'repo1', hostId: 'local' })
        )
      }
    })
    store.getState().ensureWorktreeRootGroup(person)
    store.getState().createTab(source)
    const unified = store.getState().unifiedTabsByWorktree[source][0]
    const before = store.getState()
    expect(before.moveTerminalTabToWorkspace(unified.id, person)).toBe(false)
    expect(store.getState()).toBe(before)
  })

  it('preserves the exact PTY, session metadata, pane layout and pending reconnect', () => {
    const tab = store.getState().createTab(source)
    const sibling = store.getState().createTab(source)
    store.getState().setAiVaultTabTitle(tab.id, {
      agent: 'codex',
      sessionId: 'saved-provider-id',
      title: 'Existing conversation'
    })
    store.setState({
      ptyIdsByTabId: { [tab.id]: ['same-live-pty'] },
      pendingReconnectTabByWorktree: { [source]: [tab.id, sibling.id] }
    })
    const before = store.getState()
    const unified = before.unifiedTabsByWorktree[source].find((item) => item.entityId === tab.id)!
    expect(before.moveTerminalTabToWorkspace(unified.id, target)).toBe(true)
    const after = store.getState()
    expect(after.tabsByWorktree[source].map((item) => item.id)).toEqual([sibling.id])
    // The moved terminal keeps its identity; the saved-title carry-over is asserted in the ordering test below.
    expect(after.tabsByWorktree[target][0].id).toBe(tab.id)
    expect(after.tabsByWorktree[target][0].workspaceMoveRevision).toBe(1)
    expect(after.ptyIdsByTabId).toBe(before.ptyIdsByTabId)
    expect(after.terminalLayoutsByTabId).toBe(before.terminalLayoutsByTabId)
    expect(after.pendingReconnectTabByWorktree).toMatchObject({
      [source]: [sibling.id],
      [target]: [tab.id]
    })
    expect(after.unifiedTabsByWorktree[target][0]).toMatchObject({
      id: unified.id,
      entityId: tab.id,
      worktreeId: target,
      groupId: after.groupsByWorktree[target][0].id
    })
  })

  it('moves a pane of terminals in order and rolls back the full move if any tab is stale', () => {
    const first = store.getState().createTab(source)
    const second = store.getState().createTab(source)
    store.setState({ ptyIdsByTabId: { [first.id]: ['pty-a'], [second.id]: ['pty-b'] } })
    const before = store.getState()
    const ids = before.unifiedTabsByWorktree[source].map((tab) => tab.id)

    expect(before.moveTerminalTabsToWorkspace([ids[0], 'missing'], target)).toBe(false)
    expect(store.getState()).toBe(before)

    expect(before.moveTerminalTabsToWorkspace(ids, target)).toBe(true)
    const after = store.getState()
    expect(after.groupsByWorktree[target][0].tabOrder).toEqual(ids)
    expect(after.tabsByWorktree[target].map((tab) => tab.id)).toEqual([first.id, second.id])
    expect(after.ptyIdsByTabId).toBe(before.ptyIdsByTabId)
    expect(after.terminalLayoutsByTabId).toBe(before.terminalLayoutsByTabId)
    expect(after.unifiedTabsByWorktree[source]).toEqual([])
  })

  it('combines tabs from different folders while preserving the original execution folder', () => {
    seedStore(store, {
      worktreesByRepo: {
        repo1: [source, target].map((id) =>
          makeWorktree({ id, repoId: 'repo1', hostId: 'local', path: `/tmp/${id}` })
        )
      }
    })
    const tab = store.getState().createTab(source)
    const unified = store.getState().unifiedTabsByWorktree[source][0]
    const existing = store.getState().createTab(target)
    const before = store.getState()
    const targetGroup = before.groupsByWorktree[target][0]
    expect(
      before.moveTerminalTabToWorkspace(unified.id, target, { groupId: targetGroup.id, index: 0 })
    ).toBe(true)
    const after = store.getState()
    expect(after.tabsByWorktree[source]).toEqual([])
    expect(after.tabsByWorktree[target].map((item) => item.id)).toEqual([tab.id, existing.id])
    expect(after.tabsByWorktree[target][0].startupCwd).toBe('/tmp/source')
    expect(after.groupsByWorktree[target][0].tabOrder).toEqual([
      unified.id,
      before.unifiedTabsByWorktree[target][0].id
    ])
  })

  it('inserts a detached tab into an occupied same-folder bar without replacing sessions', () => {
    const sourcePath = store.getState().getKnownWorktreeById(source, 'local')!.path
    seedStore(store, {
      worktreesByRepo: {
        repo1: [source, target].map((id) =>
          makeWorktree({ id, repoId: 'repo1', hostId: 'local', path: sourcePath })
        )
      }
    })
    const review = store.getState().createTab(source)
    const anthony = store.getState().createTab(target)
    // Why: setAiVaultTabTitle now routes the write through the main-owned layout, which this renderer-only store test does not run, so seed the saved session title directly.
    const savedTitle = {
      agent: 'codex' as const,
      sessionId: 'same-provider-session',
      title: 'Review'
    }
    const current = store.getState()
    store.setState({
      tabsByWorktree: {
        ...current.tabsByWorktree,
        [source]: current.tabsByWorktree[source].map((tab) =>
          tab.id === review.id ? { ...tab, aiVaultTitle: savedTitle } : tab
        )
      },
      unifiedTabsByWorktree: {
        ...current.unifiedTabsByWorktree,
        [source]: current.unifiedTabsByWorktree[source].map((tab) =>
          tab.contentType === 'terminal' && tab.entityId === review.id
            ? { ...tab, aiVaultTitle: savedTitle }
            : tab
        )
      }
    })
    const before = store.getState()
    const unified = before.unifiedTabsByWorktree[source][0]
    const targetGroup = before.groupsByWorktree[target][0]
    const layouts = before.terminalLayoutsByTabId
    expect(
      before.moveTerminalTabToWorkspace(unified.id, target, { groupId: targetGroup.id, index: 0 })
    ).toBe(true)
    const after = store.getState()
    expect(after.tabsByWorktree[target].map((tab) => tab.id)).toEqual([review.id, anthony.id])
    expect(after.groupsByWorktree[target][0].tabOrder).toEqual([
      unified.id,
      before.unifiedTabsByWorktree[target][0].id
    ])
    expect(after.tabsByWorktree[target][0].aiVaultTitle?.sessionId).toBe('same-provider-session')
    expect(after.tabBarOrderByWorktree[target]).toEqual([review.id, anthony.id])
    expect(after.unifiedTabsByWorktree[target].map((tab) => tab.sortOrder)).toEqual([0, 1])
    expect(after.terminalLayoutsByTabId).toBe(layouts)
    expect(after.tabsByWorktree[source]).toEqual([])
  })

  it('rejects a remote destination even when the folder path matches', () => {
    store.getState().createTab(source)
    const unified = store.getState().unifiedTabsByWorktree[source][0]
    store.setState({
      repos: [
        ...store.getState().repos,
        {
          ...store.getState().repos[0],
          id: 'remote',
          connectionId: 'other',
          executionHostId: 'ssh:other'
        }
      ],
      worktreesByRepo: {
        repo1: [makeWorktree({ id: source, repoId: 'repo1', hostId: 'local' })],
        remote: [makeWorktree({ id: target, repoId: 'remote', hostId: 'ssh:other' })]
      }
    })
    const before = store.getState()
    expect(before.moveTerminalTabToWorkspace(unified.id, target)).toBe(false)
    expect(store.getState()).toBe(before)
  })

  it('rejects remote-owned tabs without modifying their process or host state', () => {
    store.getState().createTab(source)
    const unified = store.getState().unifiedTabsByWorktree[source][0]
    store.setState({
      unifiedTabsByWorktree: { [source]: [{ ...unified, executionHostId: 'ssh:other' }] }
    })
    const before = store.getState()
    expect(before.moveTerminalTabToWorkspace(unified.id, target)).toBe(false)
    expect(store.getState()).toBe(before)
  })

  it('keeps empty sibling groups, selection, and the original execution folder', () => {
    const tab = store.getState().createTab(source)
    const other = store.getState().createTab(source)
    const root = store.getState().unifiedTabsByWorktree[source][0].groupId
    const empty = store
      .getState()
      .createEmptySplitGroup(source, root, 'right', { activate: false })!
    const before = store.getState()
    const unified = before.unifiedTabsByWorktree[source].find((item) => item.entityId === tab.id)!
    expect(before.moveTerminalTabToWorkspace(unified.id, target)).toBe(true)
    expect(store.getState().groupsByWorktree[source].some((group) => group.id === empty)).toBe(true)
    expect(store.getState().activeTabIdByWorktree[source]).toBe(other.id)
    expect(store.getState().tabsByWorktree[target][0]).toMatchObject({
      startupCwd: before.getKnownWorktreeById(source, 'local')!.path,
      relocatedFromWorktreeIds: [source]
    })
  })

  it('keeps a valid empty root after moving the only terminal', () => {
    store.getState().createTab(source)
    const unified = store.getState().unifiedTabsByWorktree[source][0]
    expect(store.getState().moveTerminalTabToWorkspace(unified.id, target)).toBe(true)
    const after = store.getState()
    expect(after.groupsByWorktree[source]).toHaveLength(1)
    expect(after.groupsByWorktree[source][0].id).toBe(after.activeGroupIdByWorktree[source])
    expect(after.groupsByWorktree[source][0].tabOrder).toEqual([])
  })
  it('keeps completion status with the moved tab and ignores later old-owner hooks', () => {
    const tab = store.getState().createTab(source)
    const paneKey = `${tab.id}:11111111-1111-4111-8111-111111111111`
    store
      .getState()
      .setAgentStatus(
        paneKey,
        { state: 'done', agentType: 'claude', prompt: 'Finished' },
        'Claude',
        undefined,
        { worktreeId: source, tabId: tab.id }
      )
    const before = store.getState().agentStatusByPaneKey.get(paneKey)
    const unified = store.getState().unifiedTabsByWorktree[source][0]
    expect(store.getState().moveTerminalTabToWorkspace(unified.id, target)).toBe(true)
    expect(store.getState().agentStatusByPaneKey.get(paneKey)).toEqual({
      ...before,
      worktreeId: target
    })
    store
      .getState()
      .setAgentStatus(
        paneKey,
        { state: 'done', agentType: 'claude', prompt: 'Still finished' },
        'Claude',
        undefined,
        { worktreeId: source, tabId: tab.id }
      )
    expect(store.getState().agentStatusByPaneKey.get(paneKey)?.worktreeId).toBe(target)
  })

  describe('refusal rollback', () => {
    const third = 'third'
    const addThirdWorkspace = (): void => {
      store.setState({
        worktreesByRepo: {
          repo1: [source, target, third].map((id) =>
            makeWorktree({ id, repoId: 'repo1', hostId: 'local' })
          )
        }
      })
      store.getState().ensureWorktreeRootGroup(third)
    }

    it('restores a sole tab in a non-root split group exactly after an async refusal', () => {
      store.getState().createTab(source)
      const root = store.getState().unifiedTabsByWorktree[source][0].groupId
      const splitGroup = store
        .getState()
        .createEmptySplitGroup(source, root, 'right', { activate: false })!
      const split = store.getState().createTab(source, splitGroup)
      const splitUnified = store
        .getState()
        .unifiedTabsByWorktree[source].find((item) => item.entityId === split.id)!
      store.setState({ pendingReconnectTabByWorktree: { [source]: [split.id] } })
      const before = store.getState()
      expect(before.groupsByWorktree[source]).toHaveLength(2)

      layoutApply.mode = 'refuse'
      expect(before.moveTerminalTabToWorkspace(splitUnified.id, target)).toBe(true)
      expect(store.getState().groupsByWorktree[source]).toHaveLength(1)
      flushRefusals()

      const after = store.getState()
      expect(after.groupsByWorktree[source]).toEqual(before.groupsByWorktree[source])
      expect(after.layoutByWorktree[source]).toEqual(before.layoutByWorktree[source])
      expect(after.activeGroupIdByWorktree[source]).toBe(before.activeGroupIdByWorktree[source])
      expect(after.unifiedTabsByWorktree[source]).toEqual(before.unifiedTabsByWorktree[source])
      expect(after.tabsByWorktree[source]).toEqual(before.tabsByWorktree[source])
      expect(after.activeTabIdByWorktree[source]).toBe(before.activeTabIdByWorktree[source])
      expect(after.groupsByWorktree[target]).toEqual(before.groupsByWorktree[target])
      expect(after.unifiedTabsByWorktree[target]).toEqual(before.unifiedTabsByWorktree[target])
      expect(after.tabsByWorktree[target]).toEqual(before.tabsByWorktree[target])
      expect(after.pendingReconnectTabByWorktree).toEqual(before.pendingReconnectTabByWorktree)
    })

    it('leaves a tab the user moved onward where it is when a stale refusal arrives', () => {
      addThirdWorkspace()
      const tab = store.getState().createTab(source)
      const unified = store.getState().unifiedTabsByWorktree[source][0]
      const onRefused = vi.fn()
      layoutApply.mode = 'refuse'
      expect(store.getState().moveTerminalTabToWorkspace(unified.id, target, { onRefused })).toBe(
        true
      )
      const inTarget = store
        .getState()
        .unifiedTabsByWorktree[target].find((item) => item.entityId === tab.id)!
      layoutApply.mode = 'accept'
      expect(store.getState().moveTerminalTabToWorkspace(inTarget.id, third)).toBe(true)
      flushRefusals()
      expect(onRefused).not.toHaveBeenCalled()

      const after = store.getState()
      expect(after.tabsByWorktree[third].map((item) => item.id)).toEqual([tab.id])
      expect(after.tabsByWorktree[third][0].workspaceMoveRevision).toBe(2)
      expect(after.tabsByWorktree[source]).toEqual([])
      expect(after.unifiedTabsByWorktree[source]).toEqual([])
      expect(after.tabsByWorktree[target] ?? []).toEqual([])
      expect(after.unifiedTabsByWorktree[target] ?? []).toEqual([])
    })

    it('does not resurrect a tab closed before the refusal arrives', () => {
      const tab = store.getState().createTab(source)
      const unified = store.getState().unifiedTabsByWorktree[source][0]
      const onRefused = vi.fn()
      layoutApply.mode = 'refuse'
      expect(store.getState().moveTerminalTabToWorkspace(unified.id, target, { onRefused })).toBe(
        true
      )
      const inTarget = store
        .getState()
        .unifiedTabsByWorktree[target].find((item) => item.entityId === tab.id)!
      layoutApply.mode = 'accept'
      store.getState().closeUnifiedTab(inTarget.id)
      expect(() => flushRefusals()).not.toThrow()
      expect(onRefused).not.toHaveBeenCalled()

      const after = store.getState()
      expect(after.tabsByWorktree[source] ?? []).toEqual([])
      expect(after.unifiedTabsByWorktree[source] ?? []).toEqual([])
      expect(after.tabsByWorktree[target] ?? []).toEqual([])
      expect(after.unifiedTabsByWorktree[target] ?? []).toEqual([])
    })

    it('restores the live tab of a 2-tab batch and gives the stale tab exactly 1 owner', () => {
      addThirdWorkspace()
      const first = store.getState().createTab(source)
      const second = store.getState().createTab(source)
      const ids = store.getState().unifiedTabsByWorktree[source].map((item) => item.id)
      layoutApply.mode = 'refuse'
      expect(store.getState().moveTerminalTabsToWorkspace(ids, target)).toBe(true)
      const secondInTarget = store
        .getState()
        .unifiedTabsByWorktree[target].find((item) => item.entityId === second.id)!
      layoutApply.mode = 'accept'
      expect(store.getState().moveTerminalTabToWorkspace(secondInTarget.id, third)).toBe(true)
      flushRefusals()

      const after = store.getState()
      const ownersOf = (terminalId: string): string[] =>
        [source, target, third].filter((worktreeId) =>
          (after.tabsByWorktree[worktreeId] ?? []).some((item) => item.id === terminalId)
        )
      expect(ownersOf(first.id)).toEqual([source])
      expect(ownersOf(second.id)).toEqual([third])
      expect(after.unifiedTabsByWorktree[source].map((item) => item.entityId)).toEqual([first.id])
      expect(after.groupsByWorktree[source][0].tabOrder).toEqual([
        after.unifiedTabsByWorktree[source][0].id
      ])
    })

    it('keeps a tab the user creates in the destination before the refusal', () => {
      const tab = store.getState().createTab(source)
      const unified = store.getState().unifiedTabsByWorktree[source][0]
      layoutApply.mode = 'refuse'
      expect(store.getState().moveTerminalTabToWorkspace(unified.id, target)).toBe(true)
      layoutApply.mode = 'accept'
      const extra = store.getState().createTab(target)
      flushRefusals()

      const after = store.getState()
      expect(after.tabsByWorktree[source].map((item) => item.id)).toEqual([tab.id])
      expect(after.tabsByWorktree[target].map((item) => item.id)).toEqual([extra.id])
      expect(after.unifiedTabsByWorktree[target].map((item) => item.entityId)).toEqual([extra.id])
      expect(after.groupsByWorktree[target][0].tabOrder).toEqual([
        after.unifiedTabsByWorktree[target][0].id
      ])
    })

    it('keeps the drawn move when the dispatch returns false (paired-server workspace)', () => {
      const tab = store.getState().createTab(source)
      const sibling = store.getState().createTab(source)
      const unified = store
        .getState()
        .unifiedTabsByWorktree[source].find((item) => item.entityId === tab.id)!
      const onAccepted = vi.fn()
      const onRefused = vi.fn()
      layoutApply.mode = 'dispatchFails'
      expect(
        store.getState().moveTerminalTabToWorkspace(unified.id, target, { onAccepted, onRefused })
      ).toBe(true)

      // Why: a false dispatch is the window's own ownership, so the drawn move stands and nothing is restored.
      const after = store.getState()
      expect(after.tabsByWorktree[source].map((item) => item.id)).toEqual([sibling.id])
      expect(after.unifiedTabsByWorktree[source].map((item) => item.id)).not.toContain(unified.id)
      expect(after.tabsByWorktree[target].map((item) => item.id)).toEqual([tab.id])
      expect(after.unifiedTabsByWorktree[target].map((item) => item.id)).toEqual([unified.id])
      expect(onAccepted).toHaveBeenCalledTimes(1)
      expect(onAccepted).toHaveBeenCalledWith([unified.id])
      expect(onRefused).not.toHaveBeenCalled()
    })

    it('returns false and moves nothing when the projection is null', () => {
      store.getState().createTab(source)
      const before = store.getState()
      layoutApply.mode = 'dispatchFails'
      expect(before.moveTerminalTabsToWorkspace(['missing'], target)).toBe(false)
      expect(store.getState()).toBe(before)
    })

    it('calls onRefused once on an async refusal and never on success', () => {
      const tab = store.getState().createTab(source)
      const unified = store
        .getState()
        .unifiedTabsByWorktree[source].find((item) => item.entityId === tab.id)!
      const onRefused = vi.fn()
      layoutApply.mode = 'refuse'
      expect(store.getState().moveTerminalTabToWorkspace(unified.id, target, { onRefused })).toBe(
        true
      )
      expect(onRefused).not.toHaveBeenCalled()
      flushRefusals()
      expect(onRefused).toHaveBeenCalledTimes(1)

      const second = store.getState().createTab(source)
      const secondUnified = store
        .getState()
        .unifiedTabsByWorktree[source].find((item) => item.entityId === second.id)!
      const onSuccess = vi.fn()
      layoutApply.mode = 'accept'
      expect(
        store
          .getState()
          .moveTerminalTabToWorkspace(secondUnified.id, target, { onRefused: onSuccess })
      ).toBe(true)
      flushRefusals()
      expect(onSuccess).not.toHaveBeenCalled()
    })

    it('fires onAccepted once, and never onRefused, when the dispatch returns false', () => {
      const tab = store.getState().createTab(source)
      const unified = store
        .getState()
        .unifiedTabsByWorktree[source].find((item) => item.entityId === tab.id)!
      const onAccepted = vi.fn()
      const onRefused = vi.fn()
      layoutApply.mode = 'dispatchFails'
      expect(
        store.getState().moveTerminalTabToWorkspace(unified.id, target, { onAccepted, onRefused })
      ).toBe(true)
      expect(onAccepted).toHaveBeenCalledTimes(1)
      expect(onRefused).not.toHaveBeenCalled()
    })

    it('calls onRefused once when a batch spanning two folders is refused', () => {
      addThirdWorkspace()
      const inSource = store.getState().createTab(source)
      const inThird = store.getState().createTab(third)
      const ids = [
        store
          .getState()
          .unifiedTabsByWorktree[source].find((item) => item.entityId === inSource.id)!.id,
        store.getState().unifiedTabsByWorktree[third].find((item) => item.entityId === inThird.id)!
          .id
      ]
      const onRefused = vi.fn()
      layoutApply.mode = 'refuse'
      expect(store.getState().moveTerminalTabsToWorkspace(ids, target, { onRefused })).toBe(true)
      flushRefusals()
      expect(onRefused).toHaveBeenCalledTimes(1)
    })

    const batchCases: {
      order: 'source-first' | 'third-first'
      outcomes: Record<'source' | 'third', ReplyOutcome>
    }[] = [
      { order: 'source-first', outcomes: { source: 'accept', third: 'refuse' } },
      { order: 'third-first', outcomes: { source: 'accept', third: 'refuse' } },
      { order: 'source-first', outcomes: { source: 'refuse', third: 'accept' } },
      { order: 'third-first', outcomes: { source: 'refuse', third: 'accept' } },
      { order: 'source-first', outcomes: { source: 'refuse', third: 'refuse' } },
      { order: 'third-first', outcomes: { source: 'refuse', third: 'refuse' } },
      { order: 'source-first', outcomes: { source: 'call_failed', third: 'refuse' } },
      { order: 'third-first', outcomes: { source: 'call_failed', third: 'refuse' } }
    ]
    it.each(batchCases)(
      '2-source batch, $order, outcomes $outcomes: every tab keeps exactly 1 owner',
      ({ order, outcomes }) => {
        addThirdWorkspace()
        const sourceTab = store.getState().createTab(source)
        const thirdTab = store.getState().createTab(third)
        const unifiedIdIn = (worktreeId: string, terminalId: string): string =>
          store
            .getState()
            .unifiedTabsByWorktree[worktreeId].find((item) => item.entityId === terminalId)!.id
        const sourceUnified = unifiedIdIn(source, sourceTab.id)
        const thirdUnified = unifiedIdIn(third, thirdTab.id)
        const onAccepted = vi.fn()
        const onRefused = vi.fn()
        layoutApply.mode = 'refuse'
        expect(
          store.getState().moveTerminalTabsToWorkspace([sourceUnified, thirdUnified], target, {
            onAccepted,
            onRefused
          })
        ).toBe(true)
        expect(layoutApply.held.map((held) => held.sourceId).sort()).toEqual([source, third])

        const settleOrder = order === 'source-first' ? [source, third] : [third, source]
        for (const sourceId of settleOrder) {
          settleSource(sourceId, sourceId === source ? outcomes.source : outcomes.third)
        }

        const after = store.getState()
        const ownerOf = (terminalId: string): string[] =>
          [source, target, third].filter((worktreeId) =>
            (after.tabsByWorktree[worktreeId] ?? []).some((item) => item.id === terminalId)
          )
        const homeOf = (outcome: ReplyOutcome, home: string): string[] =>
          outcome === 'refuse' ? [home] : [target]
        expect(ownerOf(sourceTab.id)).toEqual(homeOf(outcomes.source, source))
        expect(ownerOf(thirdTab.id)).toEqual(homeOf(outcomes.third, third))
        for (const worktreeId of [source, target, third]) {
          const unifiedIds = (after.unifiedTabsByWorktree[worktreeId] ?? []).map((item) => item.id)
          const grouped = (after.groupsByWorktree[worktreeId] ?? []).flatMap(
            (group) => group.tabOrder
          )
          expect([...grouped].sort()).toEqual([...unifiedIds].sort())
        }

        // Why: a refused tab comes back to the source and an accepted tab stays in the target; a call_failed tab keeps its draw.
        const acceptedIds = [
          ...(outcomes.source === 'accept' ? [sourceUnified] : []),
          ...(outcomes.third === 'accept' ? [thirdUnified] : [])
        ]
        const restoredIds = [
          ...(outcomes.source === 'refuse' ? [sourceUnified] : []),
          ...(outcomes.third === 'refuse' ? [thirdUnified] : [])
        ]
        expect(onAccepted.mock.calls.map((call) => [...call[0]].sort())).toEqual(
          acceptedIds.length > 0 ? [[...acceptedIds].sort()] : []
        )
        expect(onRefused.mock.calls.map((call) => [...call[0]].sort())).toEqual(
          restoredIds.length > 0 ? [[...restoredIds].sort()] : []
        )
      }
    )

    it('keeps a same-tab edit made in the destination while the refusal is pending', () => {
      const tab = store.getState().createTab(source)
      const unified = store.getState().unifiedTabsByWorktree[source][0]
      layoutApply.mode = 'refuse'
      expect(store.getState().moveTerminalTabToWorkspace(unified.id, target)).toBe(true)
      // Why: a rename that lands while the tab sits in the destination must survive the refusal.
      const current = store.getState()
      store.setState({
        tabsByWorktree: {
          ...current.tabsByWorktree,
          [target]: current.tabsByWorktree[target].map((item) =>
            item.id === tab.id ? { ...item, customTitle: 'Renamed while pending' } : item
          )
        }
      })
      flushRefusals()

      const after = store.getState()
      expect(after.tabsByWorktree[source].find((item) => item.id === tab.id)?.customTitle).toBe(
        'Renamed while pending'
      )
      expect(after.tabsByWorktree[target] ?? []).toEqual([])
    })

    it('reports only the accepted tab to onAccepted and calls neither callback on an ambiguous reply', () => {
      const tab = store.getState().createTab(source)
      const unified = store.getState().unifiedTabsByWorktree[source][0]
      const onAccepted = vi.fn()
      const onRefused = vi.fn()
      layoutApply.mode = 'refuse'
      expect(
        store.getState().moveTerminalTabToWorkspace(unified.id, target, { onAccepted, onRefused })
      ).toBe(true)
      settleSource(source, 'call_failed')

      expect(onAccepted).not.toHaveBeenCalled()
      expect(onRefused).not.toHaveBeenCalled()
      // Why: with no main frame stream open, nothing would correct a rollback, so the drawn move stays.
      expect(store.getState().tabsByWorktree[target].map((item) => item.id)).toEqual([tab.id])
    })

    it('fires onAccepted once with the accepted tab when main accepts a single move', () => {
      store.getState().createTab(source)
      const unified = store.getState().unifiedTabsByWorktree[source][0]
      const onAccepted = vi.fn()
      const onRefused = vi.fn()
      layoutApply.mode = 'refuse'
      expect(
        store.getState().moveTerminalTabToWorkspace(unified.id, target, { onAccepted, onRefused })
      ).toBe(true)
      settleSource(source, 'accept')

      expect(onAccepted).toHaveBeenCalledTimes(1)
      expect(onAccepted).toHaveBeenCalledWith([unified.id])
      expect(onRefused).not.toHaveBeenCalled()
    })

    it('does not fire onAccepted for an old acceptance after the tab moved away and back, and always settles', () => {
      addThirdWorkspace()
      const tab = store.getState().createTab(source)
      const unified = store.getState().unifiedTabsByWorktree[source][0]
      const onAccepted = vi.fn()
      const onRefused = vi.fn()
      const onSettled = vi.fn()
      layoutApply.mode = 'refuse'
      expect(
        store
          .getState()
          .moveTerminalTabToWorkspace(unified.id, target, { onAccepted, onRefused, onSettled })
      ).toBe(true)
      // The first move's reply is still held while the tab goes out and comes back.
      layoutApply.mode = 'accept'
      const inTarget = store.getState().unifiedTabsByWorktree[target][0]
      expect(store.getState().moveTerminalTabToWorkspace(inTarget.id, third)).toBe(true)
      const inThird = store.getState().unifiedTabsByWorktree[third][0]
      expect(store.getState().moveTerminalTabToWorkspace(inThird.id, target)).toBe(true)
      expect(store.getState().tabsByWorktree[target][0].id).toBe(tab.id)

      settleSource(source, 'accept')

      expect(onAccepted).not.toHaveBeenCalled()
      expect(onRefused).not.toHaveBeenCalled()
      expect(onSettled).toHaveBeenCalledTimes(1)
    })

    it.each(['accept', 'refuse', 'call_failed'] as const)(
      'fires onSettled exactly once for a %s reply',
      (outcome) => {
        const tab = store.getState().createTab(source)
        const unified = store
          .getState()
          .unifiedTabsByWorktree[source].find((item) => item.entityId === tab.id)!
        const onSettled = vi.fn()
        layoutApply.mode = 'refuse'
        expect(store.getState().moveTerminalTabToWorkspace(unified.id, target, { onSettled })).toBe(
          true
        )
        expect(onSettled).not.toHaveBeenCalled()
        settleSource(source, outcome)
        expect(onSettled).toHaveBeenCalledTimes(1)
      }
    )
  })
})
