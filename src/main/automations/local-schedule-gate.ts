import type { Store } from '../persistence'
import type { Automation } from '../../shared/automations-types'
import type { AutomationRunWriter } from './run-history/run-writer'
import { missedBeyondGrace, recordMissedRun } from './dispatch/dispatch-refusal'

const LOCAL_RESOURCE_DEFERRAL_LIMIT_MS = 24 * 60 * 60 * 1000

export class ScheduledLocalAutomationDeferredError extends Error {}

/** Keep a local scheduled occurrence due until the laptop is quiet and no other agent run owns it. */
export function canStartScheduledLocalAutomation(
  automation: Pick<Automation, 'executionTargetType'> & Partial<Pick<Automation, 'precheck'>>,
  store: Pick<Store, 'listAutomations' | 'listAutomationRuns'>,
  ready: (() => boolean) | null
): boolean {
  if (automation.precheck?.only === true || automation.executionTargetType !== 'local' || !ready) {
    return true
  }
  if (!ready()) {
    return false
  }
  const localIds = new Set(
    store
      .listAutomations()
      .filter((item) => item.executionTargetType === 'local')
      .map((item) => item.id)
  )
  return !store
    .listAutomationRuns()
    .some(
      (run) =>
        localIds.has(run.automationId) &&
        (run.status === 'dispatching' || run.status === 'dispatched')
    )
}

type DeferredRunStore = Pick<Store, 'listAutomationRuns'>

function deferredRun(automation: Automation, store: DeferredRunStore) {
  return store
    .listAutomationRuns(automation.id)
    .find((run) => run.trigger === 'scheduled' && run.status === 'pending')
}

function changedSince(automation: Automation, run: { definitionRevision?: number }): boolean {
  return (automation.definitionRevision ?? 0) !== (run.definitionRevision ?? 0)
}

async function skipChangedRun(runs: AutomationRunWriter, runId: string): Promise<void> {
  await runs.updateRun({
    runId,
    status: 'skipped_unavailable',
    error: 'This automation changed while its local run was waiting for resources.'
  })
}

/** An edit can move the next run ahead, so its waiting row must settle before that slot is due. */
export async function settleChangedDeferredRun(input: {
  automation: Automation
  store: DeferredRunStore
  runs: AutomationRunWriter
}): Promise<void> {
  const { automation, store, runs } = input
  // Unedited automations have nothing to settle, so they skip the history read.
  if (automation.executionTargetType !== 'local' || !automation.definitionRevision) {
    return
  }
  const run = deferredRun(automation, store)
  if (run && changedSince(automation, run)) {
    await skipChangedRun(runs, run.id)
  }
}

/** Persist one deferred occurrence so laptop activity or an app restart cannot consume its grace. */
export async function prepareScheduledAutomation(input: {
  automation: Automation
  store: Pick<
    Store,
    | 'listAutomations'
    | 'listAutomationRuns'
    | 'getLatestAutomationOccurrence'
    | 'getAutomationScheduleSpreadMs'
  >
  runs: AutomationRunWriter
  ready: (() => boolean) | null
  now: number
  wakeGateDelayMs: number
}): Promise<number | null> {
  const { automation, store, runs, ready, now, wakeGateDelayMs } = input
  let deferred =
    automation.executionTargetType === 'local' && ready ? deferredRun(automation, store) : undefined
  let scheduledFor = deferred?.scheduledFor ?? store.getLatestAutomationOccurrence(automation, now)
  if (scheduledFor === null) {
    await runs.advanceNextRun(automation.id, now)
    return null
  }
  const changedWhileWaiting = deferred && changedSince(automation, deferred)
  const expired = deferred && now - deferred.createdAt >= LOCAL_RESOURCE_DEFERRAL_LIMIT_MS
  if (deferred && (changedWhileWaiting || expired)) {
    await (changedWhileWaiting
      ? skipChangedRun(runs, deferred.id)
      : runs.updateRun({
          runId: deferred.id,
          status: 'skipped_missed',
          error:
            'This run waited 24 hours for the computer to be idle with enough local resources and was skipped.'
        }))
    const currentOccurrence = store.getLatestAutomationOccurrence(automation, now)
    if (currentOccurrence === null || currentOccurrence <= deferred.scheduledFor) {
      await runs.advanceNextRun(automation.id, now)
      return null
    }
    scheduledFor = currentOccurrence
    deferred = undefined
  }
  const spreadMs = store.getAutomationScheduleSpreadMs(automation, scheduledFor)
  if (!deferred && now < scheduledFor + spreadMs) {
    return null
  }
  if (
    !deferred &&
    missedBeyondGrace({ automation, scheduledFor, now, wakeGateDelayMs, spreadMs })
  ) {
    await recordMissedRun({ runs, automation, scheduledFor })
    await runs.advanceNextRun(automation.id, now)
    return null
  }
  if (!canStartScheduledLocalAutomation(automation, store, ready)) {
    if (!deferred) {
      await runs.createRun(automation, scheduledFor)
    }
    return null
  }
  return scheduledFor
}
