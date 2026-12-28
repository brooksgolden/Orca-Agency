// Agency automation compatibility exports use the upstream split type definitions.
export type {
  AutomationWorkspaceMode,
  AutomationExecutionTargetType,
  AutomationSchedulerOwner,
  AutomationMissedRunPolicy,
  AutomationSchedulePreset,
  AutomationPrecheck,
  Automation,
  AutomationCreateInput,
  AutomationUpdateInput
} from './automations/automation-definition'
export type {
  AutomationRunStatus,
  AutomationRunTrigger,
  AutomationRunUsageProvider,
  AutomationRunUsageStatus,
  AutomationRunUsageAttribution,
  AutomationRunUsageUnavailableReason,
  AutomationRunUsage,
  AutomationRunOutputSnapshot,
  AutomationPrecheckResult,
  AutomationRun,
  AutomationRunsPage,
  AutomationDispatchResult
} from './automations/history/automation-run'
export type { AutomationLaunchSetupPatch } from './automations/launch/automation-launch-types'
export type {
  ExternalAutomationProvider,
  ExternalAutomationManagerStatus,
  ExternalAutomationAction,
  ExternalAutomationRunStatus,
  ExternalAutomationTarget,
  ExternalAutomationJob,
  ExternalAutomationRun,
  ExternalAutomationRunsPage,
  ExternalAutomationRunsInput,
  ExternalAutomationCreateInput,
  ExternalAutomationUpdateInput,
  ExternalAutomationManager,
  ExternalAutomationActionInput
} from './automations/external/external-automation'
export { isFinalAutomationRunStatus } from './automations/history/automation-run'
import type { Automation } from './automations/automation-definition'
import type { AutomationRun } from './automations/history/automation-run'
export type AutomationDispatchRequest = {
  automation: Automation
  run: AutomationRun
  dispatchToken: string
}
