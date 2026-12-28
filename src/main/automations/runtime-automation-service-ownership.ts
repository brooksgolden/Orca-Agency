import type { Store } from '../persistence/loading-store/store'
import type { AutomationService } from './automation-service'
import { agentHookServer } from '../agent-hooks/server/agent-hook-server'
import { recordAutomationProviderSessionOwnership } from './chat-ownership'
import {
  bindAgentSpawnProvenance,
  recordAgentSpawnedProviderSessions
} from './agent-spawn-provenance'

export function bindAutomationProviderOwnership(service: AutomationService, store: Store): void {
  bindAgentSpawnProvenance(store)
  let unsubscribe: (() => void) | null = null
  const start = service.start.bind(service)
  const stop = service.stop.bind(service)
  service.start = () => {
    start()
    unsubscribe ??= agentHookServer.subscribeProviderSessionChanges((providers) => {
      recordAutomationProviderSessionOwnership(store, providers)
      recordAgentSpawnedProviderSessions(providers)
    })
    recordAutomationProviderSessionOwnership(store, agentHookServer.getProviderSessionIdentities())
  }
  service.stop = () => {
    unsubscribe?.()
    unsubscribe = null
    stop()
  }
}
