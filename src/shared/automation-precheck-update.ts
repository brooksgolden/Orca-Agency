import type { AutomationPrecheck } from './automations/automation-definition'
import { normalizeAutomationPrecheck } from './automations/launch/automation-precheck'

export function resolveAutomationPrecheckUpdate(
  current: AutomationPrecheck | null | undefined,
  incoming: AutomationPrecheck | null | undefined,
  updated: boolean,
  onlyOverride: boolean | undefined
): AutomationPrecheck | null {
  const normalized = updated
    ? normalizeAutomationPrecheck(incoming)
    : normalizeAutomationPrecheck(current)
  const requestedOnly =
    onlyOverride ??
    (updated && typeof incoming?.only === 'boolean' ? incoming.only : current?.only === true)
  if (updated && !normalized && current?.only && onlyOverride !== false) {
    throw new Error('Disable script-only mode before clearing its precheck command.')
  }
  if (requestedOnly && !normalized?.command.trim()) {
    throw new Error('Script-only automation requires a precheck command.')
  }
  return normalized
    ? {
        ...normalized,
        ...(requestedOnly ? { only: true } : normalized.only === true ? { only: false } : {})
      }
    : null
}
