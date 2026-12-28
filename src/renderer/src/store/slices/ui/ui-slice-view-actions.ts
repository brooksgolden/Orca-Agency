import { isMainWindow } from '@/lib/workspace/ownership/window-ownership-client'
import { routeAppViewToMainWindow } from '@/lib/workspace/ownership/route-app-view-to-main-window'
import type { UISlice, UISliceGet, UISliceSet } from './ui-slice-contract'
import { rewindHistoryIndexPastView } from './workspace-navigation-history'
import { isAutomationsHistoryEntry } from './automations-page-location'
import { appendAutomationsPageEntry } from './automations-page-history'
import type { SessionGridFilter } from '../../../../../shared/session-grid-types'
import { toggleSessionGridHiddenTabId } from '../session-grid-hidden-tabs'
import { clampSessionGridZoom } from '../session-grid-zoom'

const CLEARED_SESSION_GRID_SELECTION = {
  activeSessionGridTabId: null,
  activeSessionGridWorktreeId: null
} as const

/** Hiding the picked card takes it off the board; showing another one leaves the pick alone. */
function clearedSelectionBuriedBy(
  state: Pick<UISlice, 'activeSessionGridTabId'>,
  hiddenTabIds: readonly string[]
): Partial<typeof CLEARED_SESSION_GRID_SELECTION> {
  return state.activeSessionGridTabId && hiddenTabIds.includes(state.activeSessionGridTabId)
    ? CLEARED_SESSION_GRID_SELECTION
    : {}
}

export function createUiViewActions(set: UISliceSet, get: UISliceGet): Partial<UISlice> {
  return {
    openActivityPage: () => {
      if (!isMainWindow()) {
        routeAppViewToMainWindow({ view: 'activity' })
        return
      }
      set((state) => ({
        activeView: 'activity',
        previousViewBeforeActivity:
          state.activeView === 'activity' ? state.previousViewBeforeActivity : state.activeView
      }))
    },
    closeActivityPage: () =>
      set((state) => ({
        activeView: state.previousViewBeforeActivity
      })),
    selectedAutomationId: null,
    setSelectedAutomationId: (id) => set({ selectedAutomationId: id }),
    pendingAutomationRunNavigation: null,
    setPendingAutomationRunNavigation: (navigation) =>
      set({ pendingAutomationRunNavigation: navigation }),
    automationsPageLocationRequest: null,
    setAutomationsPageLocationRequest: (location) =>
      set({ automationsPageLocationRequest: location }),
    recordAutomationsPageVisit: (location) => {
      // Why: replaying an entry must not record it again and truncate the forward stack.
      if (get().isNavigatingHistory) {
        set({ automationsPageNextVisitMode: 'push' })
        return
      }
      set((state) => ({
        ...appendAutomationsPageEntry(state, location, state.automationsPageNextVisitMode),
        automationsPageNextVisitMode: 'push'
      }))
    },
    automationsPageNextVisitMode: 'push',
    setAutomationsPageNextVisitMode: (mode) => set({ automationsPageNextVisitMode: mode }),
    automationsPageFocusTitleOnOpen: false,
    setAutomationsPageFocusTitleOnOpen: (value) => set({ automationsPageFocusTitleOnOpen: value }),
    openAutomationsPage: () => {
      if (!isMainWindow()) {
        routeAppViewToMainWindow({ view: 'automations' })
        return
      }
      const state = get()
      // Why: an open page already recorded its sub-page; a second sentinel would be a dead Back step.
      if (
        state.activeView !== 'automations' ||
        !isAutomationsHistoryEntry(state.worktreeNavHistory[state.worktreeNavHistoryIndex])
      ) {
        state.recordViewVisit('automations')
      }
      // Why: a bot's filter request is for the visit that set it, never a later ordinary open.
      set({
        automationsPageNextVisitMode: 'push',
        automationsPageFocusTitleOnOpen: true,
        automationsPageBotFilterRequest: null
      })
      set((state) => ({
        activeView: 'automations',
        previousViewBeforeAutomations:
          state.activeView === 'automations'
            ? state.previousViewBeforeAutomations
            : state.activeView
      }))
    },
    automationsPageBotFilterRequest: null,
    setAutomationsPageBotFilterRequest: (bot) => set({ automationsPageBotFilterRequest: bot }),
    closeAutomationsPage: () =>
      set((state) => ({
        activeView: state.previousViewBeforeAutomations,
        automationsPageBotFilterRequest: null,
        worktreeNavHistoryIndex: rewindHistoryIndexPastView(state, 'automations'),
        automationsPageNextVisitMode: 'push'
      })),
    openSpacePage: () => {
      get().recordFeatureInteraction?.('workspace-cleanup')
      if (typeof window !== 'undefined' && window.api?.workspaceSpace?.openWindow) {
        void window.api.workspaceSpace.openWindow()
        return
      }
      set((state) => ({
        activeView: 'space',
        previousViewBeforeSpace:
          state.activeView === 'space' ? state.previousViewBeforeSpace : state.activeView
      }))
      void get().hydrateWorkspaceSpaceFromCache?.()
    },
    closeSpacePage: () =>
      set((state) => ({
        activeView: state.previousViewBeforeSpace
      })),
    openSkillsPage: () => {
      if (!isMainWindow()) {
        routeAppViewToMainWindow({ view: 'skills' })
        return
      }
      get().recordViewVisit('skills')
      set((state) => ({
        activeView: 'skills',
        previousViewBeforeSkills:
          state.activeView === 'skills' ? state.previousViewBeforeSkills : state.activeView
      }))
    },
    closeSkillsPage: () =>
      set((state) => ({
        activeView: state.previousViewBeforeSkills,
        worktreeNavHistoryIndex: rewindHistoryIndexPastView(state, 'skills')
      })),
    botTemplateSelected: null,
    selectBotTemplate: (templateId) => set({ botTemplateSelected: templateId }),
    openSkillShare: (shareId) => {
      get().recordViewVisit('skills')
      set((state) => ({
        activeView: 'skills',
        previousViewBeforeSkills:
          state.activeView === 'skills' ? state.previousViewBeforeSkills : state.activeView,
        pendingSkillShareId: shareId
      }))
    },
    clearPendingSkillShare: () => set({ pendingSkillShareId: null }),
    openSkillsSharedLinks: () => {
      get().recordViewVisit('skills')
      set((state) => ({
        activeView: 'skills',
        previousViewBeforeSkills:
          state.activeView === 'skills' ? state.previousViewBeforeSkills : state.activeView,
        pendingSkillsSharedView: true
      }))
    },
    clearPendingSkillsSharedView: () => set({ pendingSkillsSharedView: false }),
    openArtifactsPage: () => {
      if (!isMainWindow()) {
        routeAppViewToMainWindow({ view: 'artifacts' })
        return
      }
      get().recordViewVisit('artifacts')
      set((state) => ({
        activeView: 'artifacts',
        previousViewBeforeArtifacts:
          state.activeView === 'artifacts' ? state.previousViewBeforeArtifacts : state.activeView
      }))
    },
    closeArtifactsPage: () =>
      set((state) => ({
        activeView: state.previousViewBeforeArtifacts,
        worktreeNavHistoryIndex: rewindHistoryIndexPastView(state, 'artifacts')
      })),
    openMobilePage: () => {
      if (!isMainWindow()) {
        routeAppViewToMainWindow({ view: 'mobile' })
        return
      }
      set((state) => ({
        activeView: 'mobile',
        previousViewBeforeMobile:
          state.activeView === 'mobile' ? state.previousViewBeforeMobile : state.activeView
      }))
    },
    closeMobilePage: () =>
      set((state) => ({
        activeView: state.previousViewBeforeMobile
      })),
    openPluginsPage: () => {
      if (!isMainWindow()) {
        routeAppViewToMainWindow({ view: 'plugins' })
        return
      }
      set((state) => ({
        activeView: 'plugins',
        previousViewBeforePlugins:
          state.activeView === 'plugins' ? state.previousViewBeforePlugins : state.activeView
      }))
    },
    closePluginsPage: () =>
      set((state) => ({
        activeView: state.previousViewBeforePlugins
      })),
    openSessionsPage: () => {
      get().recordViewVisit('sessions')
      set((state) => ({
        activeView: 'sessions',
        ...CLEARED_SESSION_GRID_SELECTION,
        previousViewBeforeSessions:
          state.activeView === 'sessions' ? state.previousViewBeforeSessions : state.activeView
      }))
    },
    closeSessionsPage: () =>
      set((state) => ({
        activeView: state.previousViewBeforeSessions,
        worktreeNavHistoryIndex: rewindHistoryIndexPastView(state, 'sessions')
      })),
    setSessionsGridPreset: (preset) => set({ sessionsGridPreset: preset }),
    setSessionsGridZoom: (zoom) => set({ sessionsGridZoom: clampSessionGridZoom(zoom) }),
    toggleSessionsGridShowEmpty: () =>
      set((state) => ({ sessionsGridShowEmpty: !state.sessionsGridShowEmpty })),
    // Both axes re-query the board, and the picked card may not survive the answer. Clearing in
    // the same write is what keeps the auto-ack scan from seeing the old pick under the new
    // query — a second write would publish that pairing to every listener first.
    setSessionsGridFilter: (filter: SessionGridFilter) =>
      set({ sessionsGridFilter: filter, ...CLEARED_SESSION_GRID_SELECTION }),
    setSessionsGridStateFilter: (filter) =>
      set({ sessionsGridStateFilter: filter, ...CLEARED_SESSION_GRID_SELECTION }),
    setSessionsGridScrollMode: (mode) => set({ sessionsGridScrollMode: mode }),
    setSessionsGridWheelTarget: (target) => set({ sessionsGridWheelTarget: target }),
    setSessionsGridTabOrder: (order) => set({ sessionsGridTabOrder: order }),
    setSessionsGridHiddenTabIds: (tabIds) =>
      set((state) => ({
        sessionsGridHiddenTabIds: tabIds,
        ...clearedSelectionBuriedBy(state, tabIds)
      })),
    toggleSessionsGridHiddenTab: (tabId) =>
      set((state) => {
        const sessionsGridHiddenTabIds = toggleSessionGridHiddenTabId(
          state.sessionsGridHiddenTabIds,
          tabId
        )
        return {
          sessionsGridHiddenTabIds,
          ...clearedSelectionBuriedBy(state, sessionsGridHiddenTabIds)
        }
      }),
    setActiveSessionGridTabId: (tabId, worktreeId) =>
      set({
        activeSessionGridTabId: tabId,
        activeSessionGridWorktreeId: tabId ? (worktreeId ?? null) : null
      }),
    setNewWorkspaceDraft: (draft) => set({ newWorkspaceDraft: draft }),
    clearNewWorkspaceDraft: () => set({ newWorkspaceDraft: null })
  }
}
