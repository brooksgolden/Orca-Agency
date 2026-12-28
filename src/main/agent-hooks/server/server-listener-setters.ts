import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import type { HookTransportInterferenceReport } from '../../../shared/agent-hook-listener/transport/agent-hook-transport-interference'
import { AgentHookServerAgentIdentities } from './server-agent-identities'

/** Listener and resolver setters that only assign server-state fields. Split out to keep server-listeners.ts under its line cap. */
export abstract class AgentHookServerListenerSetters extends AgentHookServerAgentIdentities {
  setLocalTerminalAgentResolver(resolver: ((paneKey: string) => TuiAgent | null) | null): void {
    this.localTerminalAgentResolver = resolver
  }

  setStartupPromptClaimListener(
    listener: (body: unknown) => boolean | 'pending',
    clear: () => void
  ): void {
    this.onStartupPromptClaim = listener
    this.clearStartupPromptClaims = clear
  }

  /** Report repeated hook-body truncation once per process; fail-open handling otherwise hides it (#11217). */
  setTransportInterferenceListener(
    listener: ((report: HookTransportInterferenceReport) => void) | null
  ): void {
    this.onTransportInterference = listener
  }
}
