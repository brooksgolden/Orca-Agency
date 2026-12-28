import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'

// Settings the router reads: the account list, the active account and the hook toggle.
export type ClaudeProfileRouterSettings = Pick<
  GlobalSettings,
  | 'claudeManagedAccounts'
  | 'activeClaudeManagedAccountId'
  | 'activeClaudeManagedAccountIdsByRuntime'
  | 'agentStatusHooksEnabled'
  | 'disabledTuiAgents'
>
