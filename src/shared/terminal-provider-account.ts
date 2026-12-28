import type { TuiAgent } from './agent-launch/catalog/tui-agent'
import type { CodexAccountSelectionTarget } from './agent-accounts/codex/codex-selection-lane'

export type TerminalProviderAccount = {
  provider: 'claude' | 'codex'
  accountId: string | null
  runtime: 'host' | 'wsl'
  wslDistro?: string | null
}

export function matchesTerminalAccountRuntime(
  account: CodexAccountSelectionTarget,
  target: CodexAccountSelectionTarget
): boolean {
  return (
    (account.runtime ?? 'host') === (target.runtime ?? 'host') &&
    (target.runtime !== 'wsl' ||
      (account.wslDistro?.trim().toLowerCase() ?? '') ===
        (target.wslDistro?.trim().toLowerCase() ?? ''))
  )
}

export function validateTerminalProviderAccount(
  choice: TerminalProviderAccount,
  launchAgent: TuiAgent | undefined,
  target: CodexAccountSelectionTarget
): void {
  if (
    !choice ||
    (choice.provider !== 'claude' && choice.provider !== 'codex') ||
    choice.provider !== launchAgent ||
    (choice.runtime !== 'host' && choice.runtime !== 'wsl') ||
    (choice.wslDistro != null && typeof choice.wslDistro !== 'string') ||
    (choice.accountId !== null &&
      (typeof choice.accountId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(choice.accountId))) ||
    !matchesTerminalAccountRuntime(choice, target)
  ) {
    throw new Error('The chosen provider account is unavailable in this terminal environment.')
  }
}
