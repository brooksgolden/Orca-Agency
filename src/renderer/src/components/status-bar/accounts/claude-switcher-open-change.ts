import { useCallback } from 'react'

// Why: the status bar reloads Claude accounts each time the switcher opens, since the login
// each account folder holds changes without a settings change.
export function useClaudeSwitcherOpenChange({
  setOpen,
  hasActiveRuntimeEnvironment,
  fetchInactiveClaudeAccountUsage,
  nativeChatPreview,
  loadAccounts
}: {
  setOpen: (open: boolean) => void
  hasActiveRuntimeEnvironment: boolean
  fetchInactiveClaudeAccountUsage: (nativeChatPreview?: boolean) => Promise<void>
  nativeChatPreview: boolean
  loadAccounts: () => Promise<unknown>
}): (nextOpen: boolean) => void {
  return useCallback(
    (nextOpen: boolean): void => {
      setOpen(nextOpen)
      if (nextOpen) {
        if (!hasActiveRuntimeEnvironment) {
          void fetchInactiveClaudeAccountUsage(nativeChatPreview)
        }
        // Why reload: the login each account folder holds changes without a settings change.
        void loadAccounts().catch((error) => {
          console.error('Failed to load Claude accounts for status bar:', error)
        })
      }
    },
    [
      fetchInactiveClaudeAccountUsage,
      hasActiveRuntimeEnvironment,
      loadAccounts,
      nativeChatPreview,
      setOpen
    ]
  )
}
