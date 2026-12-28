import { useEffect } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import {
  accountDisplayName,
  accountIdentityLabel,
  accountNicknameKey,
  providerAccountRoster
} from '@/lib/provider-account-roster'
import { useLocalProviderAccountSnapshot } from '@/lib/use-local-provider-account-snapshot'
import type {
  RateLimitState,
  ProviderRateLimits
} from '../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { HOST_SYSTEM_DEFAULT_USAGE_IDS } from '../../../../shared/agent-accounts/host-system-default-usage'
import type { ProviderAccountsSnapshot } from '@/runtime/provider-accounts/observations/runtime-provider-accounts-client'
import { createPendingProviderSnapshot } from './composition/status-bar-provider-visibility'
import { visibleFableUsage } from './fable-usage-visibility'

export type UsageChip = {
  key: string
  label?: string
  identity?: string
  limits: ProviderRateLimits
}

export function getProviderAccountUsageChips(
  providers: readonly ProviderRateLimits[],
  snapshot: ProviderAccountsSnapshot | null,
  state: RateLimitState,
  nicknames: Readonly<Record<string, string>> | undefined,
  showFableUsage: boolean
): UsageChip[] {
  return providers.flatMap((limits): UsageChip[] => {
    const { provider } = limits
    if (!snapshot || (provider !== 'claude' && provider !== 'codex')) {
      return [{ key: provider, limits: visibleFableUsage(limits, showFableUsage) }]
    }
    const accounts = providerAccountRoster(snapshot, provider)
    if (!accounts.length) {
      return [{ key: provider, limits: visibleFableUsage(limits, showFableUsage) }]
    }
    const inactive =
      provider === 'claude' ? state.inactiveClaudeAccounts : state.inactiveCodexAccounts
    return accounts.map((account) => {
      const usageId = account.id ?? HOST_SYSTEM_DEFAULT_USAGE_IDS[provider]
      const preview = inactive?.find((entry) => entry.accountId === usageId)
      // Active figures are stamped at fetch time. A provider switch can publish settings before quota clears.
      const reading = limits.usageMetadata?.readingAccount ?? limits.usageMetadata?.attemptedAccount
      const matches =
        reading &&
        reading.accountId === account.id &&
        reading.runtime === account.runtime &&
        (reading.runtime !== 'wsl' ||
          reading.wslDistro?.toLowerCase() === account.wslDistro?.toLowerCase())
      const usage = matches ? limits : preview?.rateLimits
      return {
        key: accountNicknameKey(account),
        label: accountDisplayName(account, nicknames),
        identity: accountIdentityLabel(account),
        limits: usage
          ? visibleFableUsage(usage, showFableUsage)
          : {
              provider,
              status: preview?.isFetching ? 'fetching' : 'unavailable',
              session: null,
              weekly: null,
              updatedAt: 0,
              error: null
            }
      }
    })
  })
}

export function refreshInactiveSubscriptionUsage(claude: boolean, codex: boolean): void {
  const api = window.api?.rateLimits
  if (claude) {
    void api?.fetchInactiveClaudeAccounts?.().catch(() => {})
  }
  if (codex) {
    void api?.fetchInactiveCodexAccounts?.().catch(() => {})
  }
}

export function useProviderAccountUsageChips(
  providers: readonly ProviderRateLimits[],
  useLocalAccounts: boolean,
  menuOpen: boolean,
  showFableUsage: boolean,
  statusBarItems: readonly string[]
) {
  const state = useAppStoreKey('rateLimits')
  const nicknames = useAppStoreKey('settings', (settings) => settings?.providerAccountNicknames)
  const snapshot = useLocalProviderAccountSnapshot(useLocalAccounts, menuOpen)
  const namedProviders = (['claude', 'codex'] as const).filter(
    (provider) =>
      statusBarItems.includes(provider) &&
      !providers.some((limits) => limits.provider === provider) &&
      snapshot &&
      providerAccountRoster(snapshot, provider).length > 0
  )
  const chips = getProviderAccountUsageChips(
    providers.concat(
      namedProviders.map((provider) => state[provider] ?? createPendingProviderSnapshot(provider))
    ),
    snapshot,
    state,
    nicknames,
    showFableUsage
  )
  const claude = chips
    .filter((chip) => chip.label && chip.limits.provider === 'claude')
    .map((chip) => chip.key)
    .join('|')
  const codex = chips
    .filter((chip) => chip.label && chip.limits.provider === 'codex')
    .map((chip) => chip.key)
    .join('|')
  useEffect(() => {
    refreshInactiveSubscriptionUsage(Boolean(claude), Boolean(codex))
  }, [claude, codex, menuOpen])
  return chips
}
