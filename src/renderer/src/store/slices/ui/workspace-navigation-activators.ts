// Why: bound per-session history growth; 50 keeps goBack/goForward's linear scans cheap yet is never hit in normal use.
import type { ActivateFn, ViewActivateFn } from './workspace-navigation-history'

export let activator: ActivateFn | null = null
export let viewActivator: ViewActivateFn | null = null

export function setWorktreeNavActivator(fn: ActivateFn | null): void {
  activator = fn
}

// Why: injected to avoid an import cycle — the UI slice already depends on this module.
export function setWorktreeNavViewActivator(fn: ViewActivateFn | null): void {
  viewActivator = fn
}
