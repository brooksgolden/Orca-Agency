// @protected-copy: copy consumed by destructive automation confirmations.
import type React from 'react'
import type { Badge } from '@/components/ui/badge'
import type {
  ExternalAutomationManager,
  ExternalAutomationRun
} from '../../../../../shared/automations/external/external-automation'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import {
  formatAutomationDateTime,
  formatAutomationDateTimeWithRelative
} from '../automation-page-parts'

export function formatExternalDate(
  value: string | null,
  now: number,
  t?: Translate,
  intlLocale?: string,
  format = formatAutomationDateTimeWithRelative
): string {
  if (!value) {
    return formatAutomationDateTime(null, t, intlLocale)
  }
  const parsed = Date.parse(value)
  if (!Number.isFinite(parsed)) {
    return value
  }
  return format(parsed, now, t, intlLocale)
}

export function getExternalProviderLabel(manager: ExternalAutomationManager): string {
  return manager.provider === 'hermes' ? 'Hermes' : 'OpenClaw'
}

export function getExternalTargetKindLabel(
  manager: ExternalAutomationManager,
  t: Translate = translate
): string {
  return manager.target.type === 'ssh'
    ? t('auto.components.automations.externalDisplay.sshHost', 'SSH host')
    : t('auto.components.automations.externalDisplay.local', 'Local')
}

export function getExternalRunStatusLabel(run: ExternalAutomationRun): string {
  switch (run.status) {
    case 'completed':
      return 'Completed'
    case 'failed':
      return 'Failed'
    case 'unknown':
      return 'Unknown'
  }
}

export function getExternalRunStatusVariant(
  run: ExternalAutomationRun
): React.ComponentProps<typeof Badge>['variant'] {
  switch (run.status) {
    case 'completed':
      return 'secondary'
    case 'failed':
      return 'destructive'
    case 'unknown':
      return 'outline'
  }
}
