import type { AppState } from '@/store/types'
import { parsePaneKey } from '../../../../../shared/workspace-layout/stable-pane-id'
import { ReplacedListLookup } from './replaced-list-lookup'
import type { AgentHibernationRuntimeOwner } from './agent-hibernation-runtime-owner'
import { toRuntimePtyId } from './agent-hibernation-pane-eligibility'

// A one-pane re-check finds its tab and its bound process without re-reading a sibling's edit.
export const paneBindings = new ReplacedListLookup<string>((ptyId) => ptyId)

/** Narrows a re-check to the one pane about to sleep, under the owner its sleep was asked of. */
export type TargetPane = { tabId: string; paneKey: string; owner: AgentHibernationRuntimeOwner }

const NO_BINDINGS: readonly string[] = []

/** The pane's tab bound to just the pane's own live process; a read-only plan input, not a layout write. */
export function paneTabBindings(state: AppState, pane: TargetPane): Record<string, string[]> {
  const bound = state.ptyIdsByTabId[pane.tabId] ?? NO_BINDINGS
  // The planner reads bound processes under their runtime id, so one of the pane's ids is enough.
  const live = panePtyIds(state, pane).find((id) => paneBindings.find(bound, id) !== undefined)
  return Object.fromEntries([[pane.tabId, live ? [live] : []]])
}

/** The target pane's own process, under its window and runtime ids: siblings in its split are not read. */
export function panePtyIds(state: AppState, pane: TargetPane): string[] {
  const leafId = parsePaneKey(pane.paneKey)?.leafId
  const ptyId = leafId ? state.terminalLayoutsByTabId[pane.tabId]?.ptyIdsByLeafId?.[leafId] : null
  return ptyId ? [...new Set([ptyId, toRuntimePtyId(ptyId)])] : []
}
