import { translate } from '@/i18n/i18n'
import { providerAccountNickname, type AccountProvider } from '@/lib/provider-account-roster'
import { systemProviderAccountKey } from '../../../../shared/provider-account-identity'

type SwitchTarget = { id: string | null; label: string; active: boolean }

export function accountSwitcherLabels(
  provider: AccountProvider,
  group: { runtimeTarget: { runtime: string }; targets: SwitchTarget[] } | undefined,
  email: string | null | undefined,
  scope: string | null | undefined,
  nicknames: Readonly<Record<string, string>> | undefined
) {
  const systemKey =
    group?.runtimeTarget.runtime === 'host' ? systemProviderAccountKey(email, scope) : null
  const accountKey = (id: string | null) => id ?? systemKey
  const accountLabel = (target: SwitchTarget) =>
    providerAccountNickname(provider, accountKey(target.id), nicknames) ?? target.label
  const active = group?.targets.find((target) => target.active)
  return { activeLabel: active && accountLabel(active), accountKey, accountLabel }
}

export function accountSwitcherHostLabel(remote: boolean, hostName: string | null | undefined) {
  if (remote) {
    return (
      hostName ??
      translate('auto.components.status.bar.StatusBar.remoteServerLabel', 'Remote server')
    )
  }
  return undefined
}
