import type { Automation } from '../../../shared/automations-types'
import { automationWithLaunchSetup } from '../../../shared/automations/launch/automation-launch-setup'
import type { PersistedState } from '../../../shared/orca-profiles/persisted-state-types'
import { normalizeAutomationSessionReuse } from './automation-context-migration'

export function listAutomations(state: PersistedState): Automation[] {
  return (state.automations ?? [])
    .map((automation) => automationWithLaunchSetup(normalizeAutomationSessionReuse(automation)))
    .sort((left, right) => left.name.localeCompare(right.name))
}
