import type { ClaudeSwitcherMenuProps } from './ClaudeSwitcherMenu'
import type { ChatAccountAction } from './ProviderAccountChatButton'
import type { OwnerUsageRateLimits } from '../usage/use-owner-usage-rate-limits'
import type { AccountOwner } from '@/runtime/provider-accounts/ownership/wsl-host-account-owner'

export type ClaudeSwitcherForOwnerProps = Omit<
  ClaudeSwitcherMenuProps,
  'chatAction' | 'ownerUsage'
> & {
  chatAction?: ChatAccountAction
  /** Rows, roster and readings all come from this owner's observation. */
  ownerUsage: OwnerUsageRateLimits
  owner: AccountOwner
}
