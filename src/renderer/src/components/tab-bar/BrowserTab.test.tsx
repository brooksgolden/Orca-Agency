/**
 * @vitest-environment happy-dom
 */
import type { ReactNode } from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWorkspace as BrowserTabState } from '../../../../shared/browser/workspaces/browser-workspace-types'
import BrowserTab from './browser-tabs/BrowserTab'

vi.mock('../sidebar/chat-sidebar-detach', () => ({ detachTerminalChat: vi.fn() }))
vi.mock('./terminal-tabs/SortableTab', () => ({
  CLOSE_ALL_CONTEXT_MENUS_EVENT: 'close-all-context-menus'
}))
vi.mock('./pane-actions/TabWorkspaceLayoutMenuSection', () => ({
  TabWorkspaceLayoutMenuSection: () => null
}))

vi.mock('./strip/use-tab-strip-slot-props', () => ({
  useTabStripSlotProps: () => ({ className: '', 'data-tab-strip-slot': '' })
}))

vi.mock('@dnd-kit/sortable', () => ({
  useSortable: () => ({
    attributes: {},
    listeners: { onPointerDown: vi.fn() },
    setNodeRef: vi.fn()
  })
}))

// Why: the menu is lazy and opened only on right-click; the favicon tests render the closed tab.
vi.mock('@/components/ui/context-menu', () => ({
  ContextMenu: ({ children }: { children?: ReactNode }) => children,
  ContextMenuTrigger: ({ children }: { children?: ReactNode }) => children,
  ContextMenuContent: () => null,
  ContextMenuItem: () => null,
  ContextMenuSeparator: () => null,
  ContextMenuShortcut: () => null,
  ContextMenuLabel: () => null,
  ContextMenuSub: () => null,
  ContextMenuSubContent: () => null,
  ContextMenuSubTrigger: () => null
}))

vi.mock('./strip/TabHoverCard', () => ({
  TabHoverCard: ({ children }: { children?: ReactNode }) => children
}))

vi.mock('@/components/ui/tooltip', () => ({
  Tooltip: ({ children }: { children?: ReactNode }) => children,
  TooltipContent: () => null,
  TooltipTrigger: ({ children }: { children?: ReactNode }) => children
}))

vi.mock('../browser-pane/describe-page/live-browser-url-registry', () => ({
  getLiveBrowserUrl: () => null
}))

function baseBrowserTab(overrides: Partial<BrowserTabState> = {}): BrowserTabState {
  return {
    id: 'browser-1',
    worktreeId: 'wt-1',
    label: 'Browser 1',
    sessionProfileId: null,
    activePageId: 'page-1',
    pageIds: ['page-1'],
    url: 'https://example.com/',
    title: 'Example',
    loading: false,
    faviconUrl: null,
    canGoBack: false,
    canGoForward: false,
    loadError: null,
    createdAt: 0,
    ...overrides
  }
}

function tabProps(tab: BrowserTabState, unifiedTabId: string) {
  return {
    tab,
    isActive: true,
    isPinned: false,
    hasTabsToRight: false,
    hasTabsToLeft: false,
    tabCount: 1,
    onActivate: () => {},
    onClose: () => {},
    onCloseOthers: () => {},
    onCloseToRight: () => {},
    onCloseToLeft: () => {},
    onDuplicate: () => {},
    onTogglePin: () => {},
    dragData: {
      kind: 'tab' as const,
      worktreeId: tab.worktreeId,
      groupId: 'group-1',
      unifiedTabId,
      visibleTabId: tab.id,
      tabType: 'browser' as const,
      label: tab.title
    },
    dropIndicator: undefined
  }
}

let container: HTMLDivElement | null = null
let root: Root | null = null

// Re-rendering the same root keeps the favicon's state across updates, as the live tab strip does.
function renderTab(tab: BrowserTabState, unifiedTabId = tab.id): HTMLElement {
  if (!container || !root) {
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
  }
  act(() => {
    root?.render(<BrowserTab {...tabProps(tab, unifiedTabId)} />)
  })
  return container
}

function images(host: HTMLElement): HTMLImageElement[] {
  return Array.from(host.querySelectorAll<HTMLImageElement>('img'))
}

function globes(host: HTMLElement): SVGElement[] {
  return Array.from(host.querySelectorAll<SVGElement>('svg.lucide-globe'))
}

describe('BrowserTab favicon', { timeout: 30_000 }, () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    act(() => {
      root?.unmount()
    })
    root = null
    container?.remove()
    container = null
  })

  it('renders the favicon image when faviconUrl is present', () => {
    const iconUrl = 'https://example.com/favicon.ico'
    const host = renderTab(baseBrowserTab({ faviconUrl: iconUrl }))

    const found = images(host)
    expect(found).toHaveLength(1)
    expect(found[0].getAttribute('src')).toBe(iconUrl)
    expect(found[0].getAttribute('alt')).toBe('')
    expect(found[0].getAttribute('aria-hidden')).toBe('true')
    expect(found[0].getAttribute('draggable')).toBe('false')
    expect(found[0].className).toContain('size-3')
    expect(found[0].className).toContain('mr-1')
    expect(found[0].className).toContain('shrink-0')
    expect(found[0].className).toContain('object-contain')
    expect(found[0].className).not.toContain('drop-shadow')
    expect(globes(host)).toHaveLength(0)
  })

  it('keeps the globe fallback for blank tabs without faviconUrl', () => {
    const host = renderTab(
      baseBrowserTab({
        url: 'about:blank',
        title: 'about:blank',
        faviconUrl: null
      })
    )

    expect(images(host)).toHaveLength(0)
    const found = globes(host)
    expect(found).toHaveLength(1)
    expect(found[0].getAttribute('class')).toContain('size-3')
    expect(found[0].getAttribute('class')).toContain('mr-1')
    expect(found[0].getAttribute('class')).toContain('shrink-0')
    expect(found[0].getAttribute('class')).toContain('text-blue-500')
  })

  it('falls back to the globe after the favicon image errors', () => {
    const tab = baseBrowserTab({ faviconUrl: 'https://example.com/favicon.ico' })
    const host = renderTab(tab)

    act(() => {
      images(host)[0].dispatchEvent(new Event('error'))
    })

    expect(images(host)).toHaveLength(0)
    expect(globes(host)).toHaveLength(1)
  })

  it('resets the image-error fallback when faviconUrl changes', () => {
    const tab = baseBrowserTab({ faviconUrl: 'https://example.com/favicon.ico' })
    const host = renderTab(tab)

    act(() => {
      images(host)[0].dispatchEvent(new Event('error'))
    })
    expect(globes(host)).toHaveLength(1)

    const nextIconUrl = 'data:image/png;base64,abc123'
    renderTab(baseBrowserTab({ id: tab.id, faviconUrl: nextIconUrl }))

    const found = images(host)
    expect(found).toHaveLength(1)
    expect(found[0].getAttribute('src')).toBe(nextIconUrl)
    expect(globes(host)).toHaveLength(0)
  })

  it('retries a failed favicon after a navigation clears and restores the same url', () => {
    const iconUrl = 'https://example.com/favicon.ico'
    const tab = baseBrowserTab({ faviconUrl: iconUrl })
    const host = renderTab(tab)

    act(() => {
      images(host)[0].dispatchEvent(new Event('error'))
    })
    expect(globes(host)).toHaveLength(1)

    // A load clears the favicon, then the same site reports it again.
    renderTab(baseBrowserTab({ id: tab.id, faviconUrl: null }))
    expect(globes(host)).toHaveLength(1)

    renderTab(baseBrowserTab({ id: tab.id, faviconUrl: iconUrl }))

    const found = images(host)
    expect(found).toHaveLength(1)
    expect(found[0].getAttribute('src')).toBe(iconUrl)
    expect(globes(host)).toHaveLength(0)
  })
})
