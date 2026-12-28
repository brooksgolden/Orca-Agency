import { describe, expect, it } from 'vitest'
import type { ProviderAccountsSnapshot } from '@/runtime/provider-accounts/observations/runtime-provider-accounts-client'
import { createEmptyRateLimitState } from '../../../../shared/agent-usage/rate-limits/rate-limit-state-factory'
import { systemProviderAccountKey } from '../../../../shared/provider-account-identity'
import type { ProviderRateLimits } from '../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { HOST_SYSTEM_DEFAULT_USAGE_IDS } from '../../../../shared/agent-accounts/host-system-default-usage'
import { getProviderAccountUsageChips } from './provider-account-usage'

const systemKey = systemProviderAccountKey('personal@example.test')!
const snapshot: ProviderAccountsSnapshot = {
  claude: {
    activeAccountId: 'firm',
    systemDefaultEmail: 'personal@example.test',
    accounts: [
      {
        id: 'firm',
        email: 'firm@example.test',
        authMethod: 'subscription-oauth',
        createdAt: 1,
        updatedAt: 1,
        lastAuthenticatedAt: 1
      }
    ]
  },
  codex: { activeAccountId: null, accounts: [] },
  rateLimits: null
}

const makeUsage = (usedPercent: number, accountId: string | null): ProviderRateLimits => ({
  provider: 'claude',
  status: 'ok',
  session: { usedPercent, windowMinutes: 300, resetsAt: 300, resetDescription: null },
  weekly: null,
  updatedAt: 1,
  error: null,
  usageMetadata: { readingAccount: { accountId, runtime: 'host', wslDistro: null } }
})

describe('subscription usage chips', () => {
  it('shows named system and managed accounts with independent quota', () => {
    const firm = makeUsage(74, 'firm')
    const state = createEmptyRateLimitState({
      claude: firm,
      inactiveClaudeAccounts: [
        {
          accountId: HOST_SYSTEM_DEFAULT_USAGE_IDS.claude,
          rateLimits: makeUsage(23, null),
          updatedAt: 1,
          isFetching: false
        }
      ]
    })
    const chips = getProviderAccountUsageChips(
      [firm],
      snapshot,
      state,
      {
        [`claude:${systemKey}`]: 'Personal',
        'claude:firm': 'Firm'
      },
      true
    )
    expect(chips.map((chip) => [chip.label, chip.limits.session?.usedPercent])).toEqual([
      ['Personal', 23],
      ['Firm', 74]
    ])
  })

  it('preserves usage attribution during a switch and never assigns unknown quota to other rows', () => {
    const previous = makeUsage(74, null)
    const state = createEmptyRateLimitState({ claude: previous })
    const chips = getProviderAccountUsageChips([previous], snapshot, state, undefined, true)
    expect(chips[0]?.limits.session?.usedPercent).toBe(74)
    expect(chips[1]?.limits).toMatchObject({ status: 'unavailable', session: null })
  })
})
