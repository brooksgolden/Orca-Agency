import type {
  CodexPaneAccountRecord,
  CodexPaneHomeRoute
} from './codex-pane-account-registry-types'

export function isPaneAccountRecord(value: unknown): value is CodexPaneAccountRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false
  }
  const record = value as Partial<CodexPaneAccountRecord>
  return (
    (record.selectionKey === 'host' ||
      (typeof record.selectionKey === 'string' && /^wsl:.+/.test(record.selectionKey))) &&
    (record.accountId === null || typeof record.accountId === 'string')
  )
}

// Older builds called shared-home panes with pane-local CODEX_HOME 'custom-home'.
export function readPaneHomeRoute(value: unknown): CodexPaneHomeRoute | undefined {
  if (value === 'custom-home') {
    return 'shared-home'
  }
  return value === 'real-home' ||
    value === 'shared-home' ||
    value === 'account-home' ||
    value === 'wsl-home'
    ? value
    : undefined
}
