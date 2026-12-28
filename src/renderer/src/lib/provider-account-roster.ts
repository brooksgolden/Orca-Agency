import type { ProviderAccountsSnapshot } from '@/runtime/provider-accounts/observations/runtime-provider-accounts-client'
import { translate } from '@/i18n/i18n'
import { systemProviderAccountKey } from '../../../shared/provider-account-identity'
import type { TerminalProviderAccount } from '../../../shared/terminal-provider-account'

export type AccountProvider = TerminalProviderAccount['provider']

export type ProviderAccount = {
  provider: AccountProvider
  id: string | null
  usageKey: string
  email: string
  displayName?: string
  detail?: string | null
  runtime: TerminalProviderAccount['runtime']
  wslDistro?: string | null
}

type AccountLists = Pick<ProviderAccountsSnapshot, AccountProvider | 'failedProviders'>

export function providerAccountRoster(
  snapshot: AccountLists,
  provider: AccountProvider
): ProviderAccount[] {
  if (snapshot.failedProviders?.includes(provider)) {
    return []
  }
  if (provider === 'claude') {
    const { accounts, systemDefaultEmail, systemDefaultOrganizationUuid } = snapshot.claude
    const systemKey = systemProviderAccountKey(systemDefaultEmail, systemDefaultOrganizationUuid)
    const system: ProviderAccount[] =
      systemKey && systemDefaultEmail
        ? [{ provider, id: null, usageKey: systemKey, email: systemDefaultEmail, runtime: 'host' }]
        : []
    return system.concat(
      accounts
        .filter((account) => !account.needsSignIn && !account.runsOnSystemDefault)
        .map((account) => ({
          provider,
          id: account.id,
          usageKey: account.id,
          email: account.email,
          displayName: account.displayName,
          detail: account.organizationName,
          runtime: account.managedAuthRuntime ?? 'host',
          wslDistro: account.wslDistro
        }))
    )
  }
  const { accounts, systemDefault } = snapshot.codex
  const systemKey = systemProviderAccountKey(systemDefault?.email, systemDefault?.providerAccountId)
  const system: ProviderAccount[] =
    systemDefault?.authKind === 'oauth' && systemDefault.email && systemKey
      ? [
          {
            provider,
            id: null,
            usageKey: systemKey,
            email: systemDefault.email,
            detail: systemDefault.workspaceLabel,
            runtime: 'host'
          }
        ]
      : []
  return system.concat(
    accounts.map((account) => ({
      provider,
      id: account.id,
      usageKey: account.id,
      email: account.email,
      displayName: account.displayName,
      detail: account.workspaceLabel,
      runtime: account.managedHomeRuntime ?? 'host',
      wslDistro: account.wslDistro
    }))
  )
}

export function accountNicknameKey(account: ProviderAccount): string {
  return `${account.provider}:${account.usageKey}`
}

export function accountIdentityLabel(account: ProviderAccount): string {
  const detail =
    account.detail ??
    (account.id === null
      ? translate('agentPicker.systemDefaultAccount', 'System default')
      : account.wslDistro)
  return [account.email, detail].filter(Boolean).join(' · ')
}

export function accountDisplayName(
  account: ProviderAccount,
  nicknames?: Readonly<Record<string, string>>
): string {
  return (
    account.displayName ??
    providerAccountNickname(account.provider, account.usageKey, nicknames) ??
    accountIdentityLabel(account)
  )
}

export function providerAccountNickname(
  provider: AccountProvider,
  accountKey: string | null,
  nicknames?: Readonly<Record<string, string>>
): string | undefined {
  return accountKey ? nicknames?.[`${provider}:${accountKey}`]?.trim() || undefined : undefined
}
