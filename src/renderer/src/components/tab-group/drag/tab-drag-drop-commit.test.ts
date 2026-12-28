// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DragEndEvent } from '@dnd-kit/core'
import { resolveTabDragDrop } from './tab-drag-drop-commit'
import { recordTabDragPointer } from './tab-drag-pointer'
import type { TabGroupStripHit } from '../tab-group-strip-hit'

const { stripHit, state } = vi.hoisted(() => ({
  stripHit: vi.fn(),
  state: {
    groupsByWorktree: {
      wt: [
        { id: 'source', tabOrder: ['a'] },
        { id: 'target', tabOrder: ['b', 'c'] },
        { id: 'stale', tabOrder: ['d'] }
      ]
    },
    layoutByWorktree: {},
    unifiedTabsByWorktree: {}
  }
}))
vi.mock('../../../store/index', () => ({ useAppStore: { getState: () => state } }))
vi.mock('../tab-group-strip-hit', () => ({ findTabGroupStripUnderPointer: stripHit }))
vi.mock('./tab-group-panel-split-target', () => ({
  findTabGroupPanelUnderPointer: () => null,
  resolveActivePaneColumnSplitTarget: () => null
}))
vi.mock('../../../runtime/web-session-tabs-sync/placement/web-runtime-tab-move-mirror', () => ({
  mirrorWebRuntimeTabMove: vi.fn()
}))
vi.mock('../../../runtime/workspace-layout/commands/tab-group-layout-owner-commands', () => ({
  dropTabThroughLayoutOwner: vi.fn(),
  reorderTabInGroup: vi.fn()
}))
vi.mock('../../../runtime/workspace-layout/commands/tab-drag-layout-owner-hold', () => ({
  holdTabDropThroughLayoutOwner: vi.fn()
}))
vi.mock('../../tab-bar/pane-actions/tab-move-to-pane-column', () => ({ moveTabToGroup: vi.fn() }))

function data(groupId: string, id: string) {
  return {
    kind: 'tab',
    worktreeId: 'wt',
    groupId,
    unifiedTabId: id,
    visibleTabId: id,
    tabType: 'terminal',
    label: id
  }
}

function dragEnd(): DragEndEvent {
  const activatorEvent = new Event('pointerdown')
  recordTabDragPointer(activatorEvent, { x: 220, y: 15 })
  return {
    activatorEvent,
    active: {
      id: 'a',
      data: { current: data('source', 'a') },
      rect: { current: { initial: null, translated: null } }
    },
    collisions: null,
    delta: { x: 0, y: 0 },
    over: {
      id: 'd',
      data: { current: data('stale', 'd') },
      rect: new DOMRect(0, 0, 100, 30),
      disabled: false
    }
  }
}

function targetStrip(overrides: Partial<TabGroupStripHit> = {}): TabGroupStripHit {
  return {
    groupId: 'target',
    stripRect: new DOMRect(100, 0, 200, 30),
    blocked: false,
    tabAtPointer: null,
    nextTab: null,
    lastTab: null,
    ...overrides
  }
}

function resolve(event = dragEnd()) {
  return resolveTabDragDrop({ event, worktreeId: 'wt', dragGeometryRef: { current: null } })
}

describe('tab drop release location', () => {
  beforeEach(() => stripHit.mockReset())

  it('appends to the strip under the pointer despite a stale collision on another pane', () => {
    stripHit.mockReturnValue(targetStrip())
    expect(resolve()?.drop).toEqual({ kind: 'move', tabId: 'a', groupId: 'target', index: 2 })
  })

  it('honors the visible target tab even when dnd-kit reports another pane', () => {
    const c = { unifiedTabId: 'c', visibleTabId: 'c', rect: new DOMRect(180, 0, 80, 30) }
    stripHit.mockReturnValue(targetStrip({ tabAtPointer: c, lastTab: c }))
    expect(resolve()?.drop).toEqual({ kind: 'move', tabId: 'a', groupId: 'target', index: 2 })
  })

  it('honors the marked insertion after release loses a tab with a different display id', () => {
    const event = { ...dragEnd(), over: null }
    stripHit.mockReturnValue(targetStrip())
    expect(
      resolveTabDragDrop({
        event,
        worktreeId: 'wt',
        dragGeometryRef: { current: null },
        hoveredTabInsertion: {
          groupId: 'target',
          unifiedTabId: 'b',
          visibleTabId: 'display-b',
          side: 'left'
        }
      })?.drop
    ).toEqual({ kind: 'move', tabId: 'a', groupId: 'target', index: 0 })
  })
  it('never drops a tab onto a toolbar control', () => {
    stripHit.mockReturnValue(targetStrip({ blocked: true }))
    expect(resolve()).toBeNull()
  })
})
