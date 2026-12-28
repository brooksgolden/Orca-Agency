import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAppStore } from '@/store'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { translate } from '@/i18n/i18n'
import {
  accountIdentityLabel,
  accountNicknameKey,
  type ProviderAccount
} from '@/lib/provider-account-roster'
import { SettingsSection } from './section-layout/SettingsSection'

const MAX_NICKNAME_LENGTH = 40

export function ProviderAccountNicknamesSection({ accounts }: { accounts: ProviderAccount[] }) {
  const nicknames = useAppStoreKey('settings', (settings) => settings?.providerAccountNicknames)
  const saveLock = useRef(false)
  const [saving, setSaving] = useState<string | null>(null)
  const save = async (key: string, input: string) => {
    if (saveLock.current) {
      return
    }
    const store = useAppStore.getState()
    const next = { ...store.settings?.providerAccountNicknames }
    const nickname = input.trim().slice(0, MAX_NICKNAME_LENGTH)
    if (nickname) {
      next[key] = nickname
    } else {
      delete next[key]
    }
    saveLock.current = true
    setSaving(key)
    try {
      await store.updateSettingsOrThrow({ providerAccountNicknames: next })
    } catch {
      toast.error(
        translate('providerAccountNicknames.saveError', 'Could not save the account nickname.')
      )
    } finally {
      saveLock.current = false
      setSaving(null)
    }
  }

  if (!accounts.length) {
    return null
  }
  return (
    <SettingsSection
      id="accounts-nicknames"
      title={translate('providerAccountNicknames.title', 'Account nicknames')}
      description={translate(
        'providerAccountNicknames.description',
        'Used in the terminal launch menu and usage bar. Clear a nickname to show the account email.'
      )}
      bodyClassName="divide-y divide-border"
      forceVisible
    >
      {accounts.map((account) => {
        const key = accountNicknameKey(account)
        const identity = accountIdentityLabel(account)
        const label = `${account.provider === 'claude' ? 'Claude' : 'Codex'} · ${identity}`
        const savedNickname = nicknames?.[key] ?? ''
        return (
          <NicknameRow
            key={JSON.stringify([key, savedNickname])}
            label={label}
            nickname={savedNickname}
            saving={saving !== null}
            onSave={(value) => void save(key, value)}
          />
        )
      })}
    </SettingsSection>
  )
}

function NicknameRow({
  label,
  nickname,
  saving,
  onSave
}: {
  label: string
  nickname: string
  saving: boolean
  onSave: (value: string) => void
}) {
  const [draft, setDraft] = useState(nickname)
  return (
    <form
      className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-3"
      onSubmit={(event) => {
        event.preventDefault()
        onSave(draft)
      }}
    >
      <label className="flex min-w-0 grow flex-wrap items-center justify-between gap-3 text-sm">
        <span className="min-w-0 truncate" title={label}>
          {label}
        </span>
        <Input
          className="w-48"
          placeholder={translate('providerAccountNicknames.placeholder', 'Nickname')}
          maxLength={MAX_NICKNAME_LENGTH}
          value={draft}
          onChange={(event) => setDraft(event.currentTarget.value)}
        />
      </label>
      <Button
        type="submit"
        variant="outline"
        size="sm"
        disabled={saving || draft.trim() === nickname}
      >
        {translate('providerAccountNicknames.save', 'Save')}
      </Button>
    </form>
  )
}
