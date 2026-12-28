import { translate } from '@/i18n/i18n'

export const layoutChangedOrFull = (): string =>
  translate(
    'auto.components.workspaceSplit.useWorkspaceDropTargets.layoutChangedOrFull',
    'This pane layout changed or is full. Its contents have been kept intact.'
  )
