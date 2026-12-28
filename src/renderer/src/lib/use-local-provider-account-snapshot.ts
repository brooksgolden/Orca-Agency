import { useCallback, useEffect, useState } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import {
  getClaudeAccountRosterSyncKey,
  getCodexAccountSyncKey
} from '@/components/status-bar/accounts/provider-account-sync-key'
import {
  fetchProviderAccountsSnapshot,
  type ProviderAccountsSnapshot
} from '@/runtime/provider-accounts/observations/runtime-provider-accounts-client'

export function useLocalProviderAccountSnapshot(enabled: boolean, refreshOnOpen = false) {
  const [snapshot, setSnapshot] = useState<ProviderAccountsSnapshot | null>(null)
  const claude = useAppStoreKey('settings', (settings) => getClaudeAccountRosterSyncKey(settings))
  const codex = useAppStoreKey('settings', (settings) => getCodexAccountSyncKey(settings))
  const load = useCallback(() => {
    let current = true
    void fetchProviderAccountsSnapshot({ kind: 'local' }).then(
      (data) => {
        if (current) {
          setSnapshot((previous) => {
            if (!previous || !data.failedProviders?.length) {
              return data
            }
            const failedProviders = data.failedProviders.filter((provider) =>
              previous.failedProviders?.includes(provider)
            )
            return {
              ...data,
              claude: data.failedProviders.includes('claude') ? previous.claude : data.claude,
              codex: data.failedProviders.includes('codex') ? previous.codex : data.codex,
              failedProviders
            }
          })
        }
      },
      () => {}
    )
    return () => {
      current = false
    }
  }, [])
  useEffect(() => {
    if (enabled) {
      return load()
    }
    return undefined
  }, [enabled, claude, codex, load])
  useEffect(() => {
    if (enabled && refreshOnOpen) {
      return load()
    }
    return undefined
  }, [enabled, refreshOnOpen, load])
  return enabled ? snapshot : null
}
