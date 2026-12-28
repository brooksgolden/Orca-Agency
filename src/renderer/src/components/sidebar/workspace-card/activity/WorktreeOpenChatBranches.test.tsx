// @vitest-environment happy-dom

import React from 'react'
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DashboardAgentRow } from '@/components/dashboard/rows/dashboard-agent-row'
import type {
  TerminalLayoutSnapshot,
  TerminalTab
} from '../../../../../../shared/workspace-layout/terminal-tab-types'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import {
  composeWorktreeHostIdentity,
  type HostScopedWorktreeKey
} from '../../../../../../shared/worktree/host-qualified-identity'
import {
  buildOpenChatBranches,
  reuseOpenChatBranchesIfEqual,
  type OpenChatBranch
} from './worktree-open-chat-branches'
import { EMPTY_OPEN_CHAT_STORE_INPUTS } from './worktree-open-chat-store-inputs'
import { clearWorktreeAgentExpansionStateForTests } from './worktree-card-agents-expansion-state'
import type { BranchContext } from './worktree-agent-branch-context'

const hoisted = vi.hoisted(() => ({
  itemsByWorktree: new Map<string, OpenChatBranch[]>(),
  renders: new Map<string, number>(),
  activations: [] as { worktreeId: string; executionHostId: string | undefined }[],
  splitPartnerId: null as string | null
}))

// The partner lookup returns null here; the label falls back to "another workspace" because the
// empty catalog has no name for the partner.
vi.mock('@/lib/workspace-split-layout', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  findWorkspaceSplitPartner: () => hoisted.splitPartnerId
}))

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string, params?: Record<string, unknown>) =>
    fallback
      .replace('{{count}}', String(params?.count ?? ''))
      .replace('{{value0}}', String(params?.value0 ?? ''))
}))

vi.mock('@/lib/window-activity/use-now', () => ({ useNow: () => 0 }))

vi.mock('@/store/index', () => ({
  useAppStore: { getState: () => ({ dropAgentStatus: () => {} }) }
}))

vi.mock('@/store/use-app-store-keys', () => ({
  // The split partner lookup reads an empty catalog: these workspaces are not split.
  useAppStoreFields: (
    _keys: readonly string[],
    selector: (state: Record<string, unknown>) => unknown
  ) => selector({ workspaceSplitGroups: {}, worktreesByRepo: {} })
}))

vi.mock('./use-worktree-agent-display', () => ({
  useWorktreeAgentDisplay: () => ({ agentActivityDisplayMode: 'full', showAgentModels: false })
}))

vi.mock('./focused-agent-row-highlight', () => ({ useFocusedAgentPaneKey: () => null }))

vi.mock('./use-worktree-agent-activation', () => ({
  useWorktreeAgentActivation: (worktreeId: string, executionHostId?: string) => {
    hoisted.activations.push({ worktreeId, executionHostId })
    return () => {}
  }
}))

vi.mock('./use-worktree-open-chat-branches', () => ({
  useOpenChatBranches: (worktreeId: string) => hoisted.itemsByWorktree.get(worktreeId) ?? []
}))

import { WorktreeOpenChatBranches } from './WorktreeOpenChatBranches'

const LEAF = '11111111-1111-4111-8111-111111111111'
const WT = 'wt-a'
const CHILD = 'wt-child'
const CHILD_HOST: ExecutionHostId = 'ssh:box-1'
const WORKSPACE_NAME = 'fix-login'

function makeTabs(count: number, worktreeId = WT, prefix = 'tab'): TerminalTab[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `${prefix}-${index + 1}`,
    ptyId: null,
    worktreeId,
    title: `Chat ${index + 1}`,
    customTitle: null,
    color: null,
    sortOrder: index + 1,
    createdAt: index + 1,
    launchAgent: 'claude'
  }))
}

/** One live chat row; a new object means the chat changed, which is what the projection does. */
function makeRow(tab: TerminalTab, state: DashboardAgentRow['state'] = 'idle'): DashboardAgentRow {
  const updatedAt = 1000 + tab.createdAt
  return {
    paneKey: `${tab.id}:${LEAF}`,
    entry: {
      paneKey: `${tab.id}:${LEAF}`,
      tabId: tab.id,
      worktreeId: tab.worktreeId,
      state: state === 'working' ? 'working' : 'done',
      prompt: '',
      updatedAt,
      stateStartedAt: updatedAt,
      stateHistory: []
    },
    tab,
    agentType: 'claude',
    rowSource: 'live',
    state,
    startedAt: updatedAt
  }
}

function branchesFor(
  worktreeId: string,
  tabs: TerminalTab[],
  rows: DashboardAgentRow[]
): OpenChatBranch[] {
  const layout: TerminalLayoutSnapshot = { root: null, activeLeafId: LEAF, expandedLeafId: null }
  const activeTabId: string | null = null
  return [
    ...reuseOpenChatBranchesIfEqual(
      [],
      buildOpenChatBranches({
        ...EMPTY_OPEN_CHAT_STORE_INPUTS,
        worktreeId,
        liveRows: rows,
        tabs,
        layouts: Object.fromEntries(tabs.map((tab) => [tab.id, layout])),
        sleeping: {},
        activeTabId
      })
    )
  ]
}

/** A branch row that counts its own renders, the way a memoized AgentBranch re-renders only on new props. */
const CountingRow = React.memo(function CountingRow({ branch }: { branch: OpenChatBranch }) {
  hoisted.renders.set(branch.paneKey, (hoisted.renders.get(branch.paneKey) ?? 0) + 1)
  return <span data-testid="chat-row">{branch.row.tab.title}</span>
})

function card(foldedDescendants?: readonly HostScopedWorktreeKey[]) {
  return (
    <WorktreeOpenChatBranches
      worktreeId={WT}
      foldedDescendants={foldedDescendants}
      renderBranch={(paneKey: string, _context: BranchContext) => {
        const branch = [...hoisted.itemsByWorktree.values()]
          .flat()
          .find((item) => item.paneKey === paneKey)
        return branch ? <CountingRow key={paneKey} branch={branch} /> : null
      }}
    />
  )
}

function renderCard(items: OpenChatBranch[], foldedDescendants?: readonly HostScopedWorktreeKey[]) {
  hoisted.itemsByWorktree.set(WT, items)
  return render(card(foldedDescendants))
}

function chatTitles(root: HTMLElement): string[] {
  return within(root)
    .getAllByTestId('chat-row')
    .map((node) => node.textContent ?? '')
}

const CHILD_IDENTITY = composeWorktreeHostIdentity(CHILD_HOST, CHILD)

describe('WorktreeOpenChatBranches', () => {
  beforeEach(() => {
    hoisted.itemsByWorktree.clear()
    hoisted.renders.clear()
    hoisted.activations.length = 0
    hoisted.splitPartnerId = null
    clearWorktreeAgentExpansionStateForTests()
  })

  afterEach(() => {
    cleanup()
    clearWorktreeAgentExpansionStateForTests()
  })

  it('shows all 82 chats with no count line and no show-more button', () => {
    const tabs = makeTabs(82)
    const { container } = renderCard(
      branchesFor(
        WT,
        tabs,
        tabs.map((tab) => makeRow(tab))
      )
    )
    const root = container.querySelector('[data-open-chat-branches]') as HTMLElement
    expect(root.querySelectorAll('[data-open-chat-branch]')).toHaveLength(82)
    expect(container.querySelector('[data-open-chat-count]')).toBeNull()
    expect(screen.queryByText('82 open chats')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
    expect(hoisted.renders.size).toBe(82)
  })

  it('shows the split partner line only when there is a partner, and never names this workspace', () => {
    const tabs = makeTabs(3)
    const { container } = renderCard(
      branchesFor(
        WT,
        tabs,
        tabs.map((tab) => makeRow(tab))
      )
    )
    expect(container.querySelector('[data-split-partner]')).toBeNull()
    expect(container.textContent).not.toContain(WORKSPACE_NAME)
  })

  it("lists a folded child's chats after the parent's, activating each under its own workspace and host", () => {
    const parentTabs = makeTabs(2, WT)
    const childTabs = makeTabs(3, CHILD, 'child-tab')
    hoisted.itemsByWorktree.set(
      WT,
      branchesFor(
        WT,
        parentTabs,
        parentTabs.map((tab) => makeRow(tab))
      )
    )
    hoisted.itemsByWorktree.set(
      CHILD,
      branchesFor(
        CHILD,
        childTabs,
        childTabs.map((tab) => makeRow(tab))
      )
    )
    const { container } = render(card([CHILD_IDENTITY]))
    const root = container.querySelector('[data-open-chat-branches]') as HTMLElement
    expect(chatTitles(root)).toEqual(['Chat 1', 'Chat 2', 'Chat 1', 'Chat 2', 'Chat 3'])
    expect(hoisted.activations).toContainEqual({ worktreeId: WT, executionHostId: undefined })
    expect(hoisted.activations).toContainEqual({ worktreeId: CHILD, executionHostId: CHILD_HOST })
  })

  it('marks only the own workspace rows, so CSS can hide a list whose only row is its own chat', () => {
    const parentTabs = makeTabs(1, WT)
    const childTabs = makeTabs(1, CHILD, 'child-tab')
    hoisted.itemsByWorktree.set(
      WT,
      branchesFor(
        WT,
        parentTabs,
        parentTabs.map((tab) => makeRow(tab))
      )
    )
    hoisted.itemsByWorktree.set(
      CHILD,
      branchesFor(
        CHILD,
        childTabs,
        childTabs.map((tab) => makeRow(tab))
      )
    )
    const { container } = render(card([CHILD_IDENTITY]))
    const root = container.querySelector('[data-open-chat-branches]') as HTMLElement
    const rows = [...root.querySelectorAll('[data-open-chat-branch]')]
    expect(rows.map((row) => row.hasAttribute('data-own-chat'))).toEqual([true, false])
    expect(root.className).toContain('has-[>[data-own-chat]:only-child]:hidden')
  })

  it('renders the split partner label as a sibling before the list, not inside it', () => {
    hoisted.splitPartnerId = 'wt-partner'
    const tabs = makeTabs(1)
    const { container } = renderCard(
      branchesFor(
        WT,
        tabs,
        tabs.map((tab) => makeRow(tab))
      )
    )
    const label = container.querySelector('[data-split-partner]') as HTMLElement
    const root = container.querySelector('[data-open-chat-branches]') as HTMLElement
    expect(label.textContent).toBe('Split with another workspace')
    expect(root.contains(label)).toBe(false)
    expect(label.nextElementSibling).toBe(root)
    expect(root.querySelectorAll('[data-open-chat-branch]')).toHaveLength(1)
  })

  it("shows a folded child's chats under a parent that has no chats of its own", () => {
    const childTabs = makeTabs(4, CHILD, 'child-tab')
    hoisted.itemsByWorktree.set(WT, [])
    hoisted.itemsByWorktree.set(
      CHILD,
      branchesFor(
        CHILD,
        childTabs,
        childTabs.map((tab) => makeRow(tab))
      )
    )
    const { container } = render(card([CHILD_IDENTITY]))
    const root = container.querySelector('[data-open-chat-branches]') as HTMLElement
    expect(root.querySelectorAll('[data-open-chat-branch]')).toHaveLength(4)
    expect(root.textContent).not.toContain('open chats')
  })

  it('takes no space when neither the workspace nor its folded children have chats', () => {
    const { container } = renderCard([], [CHILD_IDENTITY])
    hoisted.itemsByWorktree.set(CHILD, [])
    const root = container.querySelector('[data-open-chat-branches]') as HTMLElement
    expect(root.children).toHaveLength(0)
    expect(root.className).toContain('empty:hidden')
  })

  it('does not re-render visible rows when a single chat changes status', () => {
    const tabs = makeTabs(82)
    const rows = tabs.map((tab) => makeRow(tab))
    const before = branchesFor(WT, tabs, rows)
    const { rerender } = renderCard(before)
    const rendersBefore = new Map(hoisted.renders)
    expect(rendersBefore.size).toBe(82)

    // Only chat 40's row object changes; every other row keeps its object, as the projection keeps unchanged rows.
    const changedPaneKey = `tab-40:${LEAF}`
    const rowsAfter = rows.map((row, index) =>
      index === 39 ? { ...row, state: 'working' as const } : row
    )
    const changed = branchesFor(WT, tabs, rowsAfter)
    const after = before.map((item, index) => (index === 39 ? changed[index] : item))
    hoisted.itemsByWorktree.set(WT, after)
    rerender(card())
    for (const [paneKey, count] of rendersBefore) {
      if (paneKey !== changedPaneKey) {
        expect(hoisted.renders.get(paneKey), paneKey).toBe(count)
      }
    }
    expect(hoisted.renders.get(changedPaneKey)).toBe(2)
  })
})
