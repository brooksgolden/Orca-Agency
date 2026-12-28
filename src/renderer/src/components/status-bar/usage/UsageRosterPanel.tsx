import React from 'react'
import { ChevronRight } from 'lucide-react'
import type { UsageChip } from '../provider-account-usage'
import { DropdownMenuItem, DropdownMenuCheckboxItem } from '@/components/ui/dropdown-menu'
import { useResetCountdownClock } from '@/components/status-bar/usage/useResetCountdownClock'
import { useTranslate } from '@/i18n/use-translate'
import type { ProviderRateLimits } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { UsagePercentageDisplay } from '../../../../../shared/agent-usage/display/usage-percentage-display'
import { UsageProviderRefreshContext } from './ProviderDetailsMenu'
import { needsUsageRefresh } from './usage-row-actions'
import {
  getUsageWindowSections,
  hasUsageData
} from '../../../../../shared/agent-usage/display/usage-provider-windows'
import { getUsageRowProviderName } from './usage-chip-title'
import { getUsageRosterRowState } from './usage-roster-row-state'
import type { StatusBarUsageMode } from '../../../../../shared/status-bar/status-bar-usage-mode'
import { sortUsageRosterProviders } from './usage-headline-sections'
import { UsageHeaderRefreshButton, UsageOptionsMenu } from './UsageOptionsMenu'
import type { UsageMachineView } from './use-usage-host-options'
import { UsageMachineSwitcher } from './UsageMachineSwitcher'
import { UsageRow } from './usage-roster-row'

export { UsageRow }

type ProviderId = ProviderRateLimits['provider']

const NO_ACCOUNT_CHIPS: readonly UsageChip[] = []

export function UsageRosterPanel({
  providers,
  accountChips = NO_ACCOUNT_CHIPS,
  showFableUsage = true,
  onShowFableUsageChange,
  display,
  statusBarUsageMode,
  isRefreshing,
  onRefresh,
  isProviderRefreshing,
  onRefreshProvider,
  onOpenProvider,
  onSignIn,
  canSignIn,
  onRenameAccounts,
  onManageAccounts,
  onUsageDetails,
  actionsAvailable = true,
  machine,
  renderRow
}: {
  providers: ProviderRateLimits[]
  accountChips?: readonly UsageChip[]
  showFableUsage?: boolean
  onShowFableUsageChange?: (show: boolean) => void
  display: UsagePercentageDisplay
  machine?: UsageMachineView
  statusBarUsageMode: StatusBarUsageMode
  isRefreshing: boolean
  onRefresh: () => void
  isProviderRefreshing?: (provider: ProviderId) => boolean
  onRefreshProvider?: (provider: ProviderId) => void
  onOpenProvider: (provider: ProviderId) => void
  onSignIn: (provider: ProviderId) => void
  canSignIn: (provider: ProviderId) => boolean
  onRenameAccounts?: () => void
  onManageAccounts: () => void
  actionsAvailable?: boolean
  onUsageDetails: () => void
  // Return null to use the default row instead of a host-supplied detail/account wrapper.
  renderRow?: (
    p: ProviderRateLimits,
    row: React.ReactNode,
    renderRowWithAction: (action: React.ReactNode) => React.ReactNode
  ) => React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const panelId = React.useId()
  // Why: one boundary-scheduled clock keeps every open row current without per-provider timers.
  const now = useResetCountdownClock(
    [...providers, ...accountChips.map((chip) => chip.limits)].flatMap((provider) => {
      const resets = getUsageWindowSections(provider).flatMap((section) =>
        section.window ? [section.window.resetsAt] : []
      )
      const retryAtMs = provider.status === 'error' ? provider.usageMetadata?.retryAtMs : undefined
      return typeof retryAtMs === 'number' && Number.isFinite(retryAtMs)
        ? [...resets, retryAtMs]
        : resets
    })
  )
  // Why primary-only: a spent Fable/MCP window must not push a healthy provider to the top.
  const sorted = sortUsageRosterProviders(providers)

  const refreshContext = React.useMemo(
    () =>
      actionsAvailable && onRefreshProvider
        ? {
            onRefreshProvider,
            isProviderRefreshing: isProviderRefreshing ?? (() => false)
          }
        : null,
    [actionsAvailable, onRefreshProvider, isProviderRefreshing]
  )

  const showMachineSwitcher =
    machine !== undefined && (machine.hasOtherMachines || machine.pickedHostId !== null)

  return (
    <div className="@container w-full text-xs">
      <div className="flex items-center justify-between gap-2 px-3.5 pb-2 pt-3">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 text-muted-foreground">
          <span className="shrink-0 text-[13px] font-semibold text-foreground">
            {t('auto.components.status.bar.UsageRosterPanel.title', 'Usage')}
          </span>
          {showMachineSwitcher && machine ? (
            <UsageMachineSwitcher machine={machine} />
          ) : (
            <span className="truncate text-[11px]">
              · {t('auto.components.status.bar.UsageRosterPanel.allAgents', 'all agents')}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <UsageHeaderRefreshButton
            disabled={!actionsAvailable}
            isRefreshing={isRefreshing}
            onRefresh={onRefresh}
          />
          <UsageOptionsMenu />
        </div>
      </div>
      <div className="border-t border-border/70" />
      {onShowFableUsageChange ? (
        <DropdownMenuCheckboxItem
          checked={showFableUsage}
          onSelect={(event) => event.preventDefault()}
          onCheckedChange={(checked) => onShowFableUsageChange(checked === true)}
        >
          {t('auto.components.status.bar.UsageRosterPanel.showFableUsage', 'Show Fable usage')}
        </DropdownMenuCheckboxItem>
      ) : null}
      {sorted.map((p) => {
        const hasAnyWindow = hasUsageData(p)
        const state = getUsageRosterRowState(p, hasAnyWindow, t, statusBarUsageMode)
        const accounts = accountChips.filter(
          (chip) => chip.label && chip.limits.provider === p.provider
        )
        const showSignInAction =
          !accounts.length && actionsAvailable && state.kind === 'sign-in' && canSignIn(p.provider)
        const noteId = state.note ? `${panelId}-note-${p.provider}` : undefined
        const providerRefreshing = isProviderRefreshing?.(p.provider) ?? false
        const showRowRefresh =
          actionsAvailable &&
          !showSignInAction &&
          Boolean(onRefreshProvider) &&
          needsUsageRefresh(p, now)
        const buildRow = (action?: React.ReactNode): React.ReactNode => (
          <UsageRow
            noteId={noteId}
            p={p}
            display={display}
            state={state}
            showSignInAction={showSignInAction}
            now={now}
            mode={statusBarUsageMode}
            onRefresh={showRowRefresh ? () => onRefreshProvider?.(p.provider) : undefined}
            isRefreshing={providerRefreshing}
            action={action}
          />
        )
        const rowNode = buildRow()
        if (showSignInAction) {
          return (
            <DropdownMenuItem
              key={p.provider}
              onSelect={() => onSignIn(p.provider)}
              className="w-full cursor-pointer rounded-none px-3.5 py-2.5"
            >
              {rowNode}
            </DropdownMenuItem>
          )
        }
        const custom = actionsAvailable ? renderRow?.(p, rowNode, buildRow) : null
        if (accounts.length) {
          return (
            <UsageProviderRefreshContext.Provider key={p.provider} value={refreshContext}>
              {custom ?? (
                <DropdownMenuItem onSelect={() => onOpenProvider(p.provider)}>
                  {getUsageRowProviderName(p)}
                </DropdownMenuItem>
              )}
              {accounts.map(({ key, label, identity, limits }) => (
                <div key={key} className="px-3.5 py-1.5">
                  <UsageRow
                    p={limits}
                    label={label}
                    identity={identity}
                    display={display}
                    state={getUsageRosterRowState(
                      limits,
                      hasUsageData(limits),
                      t,
                      statusBarUsageMode
                    )}
                    showSignInAction={false}
                    now={now}
                    mode={statusBarUsageMode}
                  />
                </div>
              ))}
            </UsageProviderRefreshContext.Provider>
          )
        }
        if (custom) {
          return (
            <UsageProviderRefreshContext.Provider key={p.provider} value={refreshContext}>
              {custom}
            </UsageProviderRefreshContext.Provider>
          )
        }
        return (
          <DropdownMenuItem
            key={p.provider}
            aria-describedby={noteId}
            disabled={!actionsAvailable}
            onSelect={() => onOpenProvider(p.provider)}
            className="w-full cursor-pointer rounded-none px-3.5 py-2.5"
          >
            {rowNode}
          </DropdownMenuItem>
        )
      })}
      <div className="border-t border-border/70" />
      <DropdownMenuItem
        disabled={!actionsAvailable}
        onSelect={onUsageDetails}
        className="w-full cursor-pointer justify-between rounded-none px-3.5 py-2.5 text-[13px] text-foreground"
      >
        {t('auto.components.status.bar.UsageRosterPanel.usageDetails', 'Usage details & history')}
        <ChevronRight size={14} className="text-muted-foreground" />
      </DropdownMenuItem>
      {onRenameAccounts && accountChips.length > 0 ? (
        <DropdownMenuItem
          disabled={!actionsAvailable}
          onSelect={onRenameAccounts}
          className="w-full cursor-pointer justify-between rounded-none px-3.5 py-2.5 text-[13px] text-foreground"
        >
          {t('statusBar.renameProviderAccounts', 'Rename accounts')}
          <ChevronRight size={14} className="text-muted-foreground" />
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem
        disabled={!actionsAvailable}
        onSelect={onManageAccounts}
        className="w-full cursor-pointer justify-between rounded-none px-3.5 py-2.5 text-[13px] text-foreground"
      >
        {t('auto.components.status.bar.StatusBar.75ded02687', 'Manage Accounts…')}
        <ChevronRight size={14} className="text-muted-foreground" />
      </DropdownMenuItem>
    </div>
  )
}
