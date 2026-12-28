import { AutomationDispatchCancelledError } from './dispatch/automation-dispatch-cancelled-error'
import type { Store } from '../persistence/loading-store/store'
import type {
  AutomationDispatchResult,
  AutomationRun
} from '../../shared/automations/history/automation-run'

/** Records a dispatch failure only while the run is still unlaunched and its dispatch generation is live. */
export function recordUnlaunchedRunFailure(
  store: Store,
  run: AutomationRun,
  isLive: () => boolean,
  error: unknown,
  markDispatchResult: (result: AutomationDispatchResult) => Promise<AutomationRun>
) {
  const current = store.listAutomationRuns(run.automationId).find((r) => r.id === run.id)
  if (
    (current?.status === 'pending' || current?.status === 'dispatching') &&
    isLive() &&
    !(error instanceof AutomationDispatchCancelledError)
  ) {
    return markDispatchResult({
      runId: run.id,
      status: 'dispatch_failed',
      error: error instanceof Error ? error.message : String(error)
    })
  }
  return undefined
}
