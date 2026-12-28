import type { ComponentProps } from 'react'
import { SettingsSearchScope } from '../section-layout/settings-section-search-context'
import {
  getAccountsGrokSearchEntries,
  getAccountsAntigravitySearchEntries
} from './accounts-search'
import { AntigravityAccountsSection } from './providers/AntigravityAccountsSection'
import { GrokAccountsSection } from './providers/GrokAccountsSection'
import { RemoteCliUsageAccountsSection } from './providers/RemoteCliUsageAccountsSection'
import type { AccountsPaneSectionModel } from './accounts-pane-types'
import type { useProviderSummaryUsage } from './use-provider-summary-usage'
import type { useAccountsPaneRoster } from './use-accounts-pane-roster'

type AntigravitySectionProps = ComponentProps<typeof AntigravityAccountsSection>

export function renderAntigravityAccountsSection(args: {
  accountOwnerKey: string
  accountRuntime: AccountsPaneSectionModel['accountRuntime']
  accountOwner: AntigravitySectionProps['owner']
  accountSwitchingEnabled: boolean
  reorderEnabled: boolean
  pausedAccounts: AntigravitySectionProps['pausedAccounts']
  accountRuntimeSentenceLabel: AntigravitySectionProps['label']
  renameHostLabel: AntigravitySectionProps['renameHostLabel']
  usage: ReturnType<typeof useProviderSummaryUsage>['antigravity']
  ownerPlatform: AntigravitySectionProps['ownerPlatform']
}): React.JSX.Element {
  const { accountRuntime } = args
  return (
    <SettingsSearchScope
      key={`antigravity:${args.accountOwnerKey}:${accountRuntime.runtime}:${accountRuntime.wslDistro ?? ''}`}
      entries={getAccountsAntigravitySearchEntries()}
    >
      <AntigravityAccountsSection
        owner={args.accountOwner}
        accountSwitchingEnabled={args.accountSwitchingEnabled}
        reorderEnabled={args.reorderEnabled}
        pausedAccounts={args.pausedAccounts}
        target={{ runtime: accountRuntime.runtime, wslDistro: accountRuntime.wslDistro }}
        label={args.accountRuntimeSentenceLabel}
        renameHostLabel={args.renameHostLabel}
        {...args.usage}
        ownerPlatform={args.ownerPlatform}
      />
    </SettingsSearchScope>
  )
}

export function renderGrokAccountsSection(args: {
  accountOwnerKey: string
  readsOwnerLocalAccounts: boolean
  environmentId: string | null
  hostLabel: string | null
  remoteRateLimits: Parameters<typeof useProviderSummaryUsage>[2]
  roster: Pick<ReturnType<typeof useAccountsPaneRoster>, 'ownerUsage' | 'applyRemoteUsageSnapshot'>
}): React.JSX.Element | null {
  if (args.readsOwnerLocalAccounts) {
    return (
      <SettingsSearchScope key="grok" entries={getAccountsGrokSearchEntries()}>
        <GrokAccountsSection />
      </SettingsSearchScope>
    )
  }
  const { environmentId, roster } = args
  if (!environmentId) {
    return null
  }
  return (
    <RemoteCliUsageAccountsSection
      key={`grok:${args.accountOwnerKey}`}
      provider="grok"
      environmentId={environmentId}
      hostLabel={args.hostLabel ?? ''}
      usage={args.remoteRateLimits?.grok ?? null}
      authConfigured={args.remoteRateLimits?.grokAuthConfigured === true}
      loaded={roster.ownerUsage?.environmentId === environmentId}
      onRefreshed={(next) => roster.applyRemoteUsageSnapshot(environmentId, 'grok', next)}
    />
  )
}
