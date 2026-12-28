import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'
import {
  accountIdentityLabel,
  accountDisplayName,
  providerAccountRoster
} from '@/lib/provider-account-roster'
import { useLocalProviderAccountSnapshot } from '@/lib/use-local-provider-account-snapshot'
import { useAppStore } from '@/store'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import {
  getLocalProjectExecutionRuntimeContext,
  getWslDistroFromPath
} from '@/runtime/hosts/preflight/local-preflight-context'
import { getRendererAppPlatform } from '@/app-shell/platform/renderer-app-platform'
import { isWslShellName } from '../../../../shared/shell/launch/local-windows-terminal-runtime'
import {
  matchesTerminalAccountRuntime,
  type TerminalProviderAccount
} from '../../../../shared/terminal-provider-account'

type Lane = Pick<TerminalProviderAccount, 'runtime' | 'wslDistro'>
export function TerminalAccountLaunchChoices({
  provider,
  worktreeId,
  disabled,
  onLaunch
}: {
  provider: TerminalProviderAccount['provider']
  worktreeId: string
  disabled?: boolean
  onLaunch: (account: TerminalProviderAccount) => void
}) {
  const snapshot = useLocalProviderAccountSnapshot(true)
  const nicknames = useAppStoreKey('settings', (settings) => settings?.providerAccountNicknames)
  const distro = useAppStore((state) => {
    if (getRendererAppPlatform() !== 'win32') {
      return null
    }
    const workspace = state.getKnownWorktreeById?.(worktreeId)
    const pathDistro = getWslDistroFromPath(workspace?.path)
    const runtime = getLocalProjectExecutionRuntimeContext(state, worktreeId)
    if (runtime?.status === 'resolved' && runtime.runtime.kind === 'wsl') {
      return runtime.runtime.distro
    }
    return (
      pathDistro ??
      (!runtime && isWslShellName(state.settings?.terminalWindowsShell)
        ? state.settings?.terminalWindowsWslDistro?.trim() || ''
        : null)
    )
  })
  const lane: Lane = distro === null ? { runtime: 'host' } : { runtime: 'wsl', wslDistro: distro }
  const accounts =
    snapshot && distro !== ''
      ? providerAccountRoster(snapshot, provider).filter((account) =>
          matchesTerminalAccountRuntime(account, lane)
        )
      : []
  if (!accounts.length) {
    return null
  }
  return (
    <div className="border-b border-border px-2.5 pt-2 pb-1.5">
      <div className="px-1.5 pb-1 text-2xs text-muted-foreground">
        {translate('agentPicker.terminalAccounts', 'Launch terminal with account')}
      </div>
      {accounts.map((account) => (
        <Button
          key={account.usageKey}
          title={accountIdentityLabel(account)}
          type="button"
          variant="ghost"
          size="xs"
          disabled={disabled}
          className="w-full justify-start px-1.5 text-left"
          onClick={() => onLaunch({ provider, accountId: account.id, ...lane })}
        >
          <span className="min-w-0 truncate">{accountDisplayName(account, nicknames)}</span>
        </Button>
      ))}
    </div>
  )
}
