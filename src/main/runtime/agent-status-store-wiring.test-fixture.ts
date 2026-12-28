import { AgentHookServer } from '../agent-hooks/server/agent-hook-server'
import { agentHookRuntimeDeps } from '../agent-hooks/runtime/agent-hook-runtime-deps'
import { installHookStatusSessionTabsRepublish } from '../agent-hooks/runtime/hook-status-session-tabs-republish'
import { AgentStatusObservedPaneIdentities } from './terminal/identity/agent-status-observed-pane-identity'
import type { OrcaRuntimeService } from './orca-runtime'

/** Exercise production status wiring using a single test-owned status server. */
export function makeAgentStatusStoreWiring() {
  const statusStore = new AgentHookServer()
  return {
    statusStore,
    deps: agentHookRuntimeDeps(statusStore, new AgentStatusObservedPaneIdentities(), () => ({
      agentStatusHooksEnabled: false
    })),
    attach: (runtime: OrcaRuntimeService) =>
      installHookStatusSessionTabsRepublish(statusStore, () => runtime)
  }
}
