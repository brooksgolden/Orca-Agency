import { MAX_PANE_KEY_LEN } from '../../../shared/agent-hook-listener/listener-limits'
import {
  parseLegacyNumericPaneKey,
  parsePaneKey
} from '../../../shared/workspace-layout/stable-pane-id'
import type { ProgramStatusFacet } from '../../../shared/program-status/facet'
import { AgentHookServerIngestLaunch } from './server-ingest-launch'

const PROGRAM_STATUS_FACET_REPUBLISH_MS = 250

export abstract class AgentHookServerIngestProgramStatus extends AgentHookServerIngestLaunch {
  ingestProgramStatusFacet(event: { paneKey: string; facet: ProgramStatusFacet | null }): void {
    const paneKey = this.resolvePaneKeyAlias(event.paneKey.trim())
    if (
      paneKey.length > MAX_PANE_KEY_LEN ||
      (!parsePaneKey(paneKey) && !parseLegacyNumericPaneKey(paneKey))
    ) {
      return
    }
    const before = this.programStatusFacets.get(paneKey)
    if (!this.programStatusFacets.set(paneKey, event.facet)) {
      return
    }
    if (before !== undefined && event.facet !== null && before.state === event.facet.state) {
      this.programStatusFacetRepublishes.deferUnlessPending(
        paneKey,
        PROGRAM_STATUS_FACET_REPUBLISH_MS,
        (currentPaneKey) => this.republishProgramStatusFacet(currentPaneKey)
      )
      return
    }
    this.programStatusFacetRepublishes.cancel(paneKey)
    this.republishProgramStatusFacet(paneKey)
  }
}
