import React from 'react'
import { cn } from '@/lib/class-names'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { ProviderRateLimits } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { UsagePercentageDisplay } from '../../../../../shared/agent-usage/display/usage-percentage-display'
import { ProviderIcon } from './provider-usage-labels'
import { UsageRefreshButton } from './UsageRefreshButton'
import { createPoolGroupLabelIndex } from '../../../../../shared/agent-usage/display/grouped-usage-pool'
import { formatPlanLabel } from './usage-roster-formatting'
import { getUsageRowProviderName } from './usage-chip-title'
import type { UsageRosterRowState } from './usage-roster-row-state'
import type { StatusBarUsageMode } from '../../../../../shared/status-bar/status-bar-usage-mode'
import { shortUsageLabel, usedSections } from './usage-headline-sections'
import { soonestResetLabel } from './usage-reset-caption'
import { formatScopedUsageTitle } from './usage-percentage-label'
import { DetailMetric } from './usage-roster-metrics'
import { formatBlockedUsageReason } from './usage-blocked-reason'
import { getBlockedUsageWindows } from '../../../../../shared/agent-usage/rate-limits/rate-limit-spent-windows'
import { PrepaidBalanceRosterSummary } from './PrepaidBalanceDetails'
import { UsageRosterRowSummary } from './UsageRosterRowSummary'
import { UsageNoteInfo } from './UsageNoteInfo'

export function UsageRow({
  p,
  display,
  state,
  showSignInAction,
  now,
  mode = 'verbose',
  noteId,
  onRefresh,
  isRefreshing = false,
  action,
  label,
  identity
}: {
  p: ProviderRateLimits
  display: UsagePercentageDisplay
  noteId?: string
  state: UsageRosterRowState
  showSignInAction: boolean
  now: number
  mode?: StatusBarUsageMode
  onRefresh?: () => void
  isRefreshing?: boolean
  action?: React.ReactNode
  label?: string
  identity?: string
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const sections = usedSections(p, t)
  const hasUsage = sections.length > 0 || Boolean(p.prepaidBalance)
  const name = label ?? getUsageRowProviderName(p)
  const plan = formatPlanLabel(p.planType, p.provider)
  const isCompact = mode === 'compact'
  // Why: Detailed lists every window below, so a top-right summary would repeat one of them.
  const showDetails = hasUsage && !isCompact
  const blocked = showDetails ? getBlockedUsageWindows(p) : null
  const soonestReset = showDetails ? soonestResetLabel(sections, now, intlLocale, t, blocked) : null
  const poolContext = showDetails
    ? {
        poolLabels: createPoolGroupLabelIndex(p.buckets ?? []),
        bucketNames: p.buckets?.length ? new Set(p.buckets.map((bucket) => bucket.name)) : undefined
      }
    : undefined
  const pulseClass = isRefreshing ? 'animate-pulse motion-reduce:animate-none' : undefined
  const statusContent = !hasUsage ? (
    <>
      {state.statusLabel ? (
        <span
          title={isCompact ? state.statusLabel : undefined}
          className={cn(
            'min-w-0 text-[11px] text-muted-foreground',
            isCompact ? 'truncate text-right' : 'break-words',
            pulseClass
          )}
        >
          {state.statusLabel}
        </span>
      ) : null}
      {state.note ? (
        <>
          <UsageNoteInfo note={state.note} />
          <span id={noteId} hidden>
            {state.note}
          </span>
        </>
      ) : null}
      {p.provider === 'antigravity' && !p.usageMetadata?.chatBilledMethod ? (
        <span
          data-usage-placeholder=""
          className={cn(
            'w-9 shrink-0 text-right text-[12px] font-medium tabular-nums text-muted-foreground',
            !isCompact && 'ml-auto',
            pulseClass
          )}
        >
          --
        </span>
      ) : null}
      {showSignInAction ? (
        <span
          className={cn(
            'shrink-0 rounded-md border border-border bg-secondary px-2.5 py-0.5 text-xs text-foreground',
            !isCompact && p.provider !== 'antigravity' && 'ml-auto'
          )}
        >
          {t('auto.components.status.bar.StatusBar.c35af53b73', 'Sign in')}
        </span>
      ) : null}
    </>
  ) : null

  return (
    <div data-usage-mode={mode} className="flex min-w-0 flex-1 flex-col gap-1">
      <div className="flex items-center gap-2.5">
        <span className="flex size-5 shrink-0 items-center justify-center rounded-md border border-border bg-secondary">
          <ProviderIcon provider={p.provider} />
        </span>
        <span
          className={cn(
            'flex shrink items-center gap-0.5 text-[13px] font-medium text-foreground',
            // Why: a fixed minimum would leave a gap before the reset that follows a short name.
            showDetails ? 'min-w-0' : 'min-w-14'
          )}
        >
          <span className="truncate" title={identity}>
            {name}
            {plan ? <span className="font-normal text-muted-foreground"> · {plan}</span> : null}
          </span>
          {onRefresh ? (
            <UsageRefreshButton
              providerName={name}
              isRefreshing={isRefreshing}
              onRefresh={onRefresh}
              stopRowEvents
            />
          ) : null}
        </span>
        {!hasUsage ? (
          isCompact ? (
            <span className="ml-auto flex min-w-0 items-center justify-end gap-2">
              {statusContent}
            </span>
          ) : (
            statusContent
          )
        ) : showDetails ? (
          <>
            {soonestReset ? (
              <span
                data-usage-reset
                className={cn('shrink-0 text-[11px] text-muted-foreground', pulseClass)}
              >
                {soonestReset}
              </span>
            ) : null}
            {action ? <span className="ml-auto shrink-0">{action}</span> : null}
          </>
        ) : (
          <span className="ml-auto flex shrink-0 items-center gap-2">
            {action}
            <span className={pulseClass}>
              <UsageRosterRowSummary p={p} display={display} now={now} />
            </span>
          </span>
        )}
      </div>
      {state.detail ? (
        <span className="pl-[30px] text-[11px] break-words text-muted-foreground">
          {state.detail}
        </span>
      ) : null}
      {showDetails && sections.length > 0 ? (
        <div className={cn('flex flex-wrap items-center gap-x-2.5 gap-y-1 pl-[30px]', pulseClass)}>
          {sections.map((section) => {
            const label = shortUsageLabel(p, section, false, t, poolContext)
            const blocker = blocked?.get(section.window)
            const title = formatScopedUsageTitle(p, { ...section, label }, display, t)
            const reason = formatBlockedUsageReason(p, blocker, now, t)
            return (
              <DetailMetric
                key={section.label}
                section={section}
                label={label}
                display={display}
                title={title && reason ? `${title}. ${reason}` : (reason ?? title)}
                blocked={blocker !== undefined}
              />
            )
          })}
        </div>
      ) : showDetails && p.prepaidBalance ? (
        <div className={pulseClass}>
          <PrepaidBalanceRosterSummary balance={p.prepaidBalance} />
        </div>
      ) : null}
    </div>
  )
}

/** Render one usage row per provider; hosts can wrap rows with account controls or detail menus. */
