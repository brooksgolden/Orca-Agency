import type React from 'react'
import type { SetupTrustMismatch } from '../../../../../shared/worktree/create-types'
import type { RuntimeEnvironmentSshBucket } from '../../../store/slices/ssh/runtime-environment-ssh'
import type {
  ExternalAutomationAction,
  ExternalAutomationJob,
  ExternalAutomationManager
} from '../../../../../shared/automations/external/external-automation'
import type { SshConnectionState } from '../../../../../shared/remote-runtime/ssh/ssh-types'
import type { ProjectHostSetup } from '../../../../../shared/project/project-types'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../shared/worktree/types'
import type { RuntimeEnvironmentStatus } from '../../../../../shared/remote-runtime/host-status/runtime-host-status'
import type { AutomationRowAction } from '../hosts/automation-captured-owner'
import type { AutomationHostTarget } from '../hosts/automation-host-client'
import type { AutomationListRow } from './automation-list-row-identity'
import type { AutomationPaneTab } from '../automation-page-state'
import type {
  AutomationListFilter,
  AutomationListSort,
  AutomationListSortField,
  AutomationListViewItem
} from './automation-list-view'
import type { AutomationHostFilter } from '../../../../../shared/automations/ownership/automation-host-filter'
import type { AutomationTemplate } from '../authoring/automation-templates'
import type { ExternalAutomationScope } from '../external/external-automation-scope-client'
import type { AutomationListSearchCounts } from './use-automation-list-search'
import type { AutomationHostCatalogView } from '../hosts/use-automation-host-catalog'
import type { AutomationHostRecoveryAction } from '../hosts/automation-host-status-descriptors'
import type { AutomationHostCatalogEntry } from '../hosts/automation-host-catalog-types'

export type AutomationsListPanelProps = {
  tabs: React.ReactNode
  notice: React.ReactNode
  hasListItems: boolean
  hasFilteredListItems: boolean
  listSearchQuery: string
  isListSearchQueryTooLarge: boolean
  onListSearchQueryChange: (query: string) => void
  listFilter: AutomationListFilter
  onListFilterChange: (filter: AutomationListFilter) => void
  searchCounts: AutomationListSearchCounts
  hostCatalog: AutomationHostCatalogView
  /** "Couldn't check {{host}}", below the host notices; given the toolbar as its focus fallback. */
  uncheckedHostsLine: (focusFallbackRef: React.RefObject<HTMLElement | null>) => React.ReactNode
  onSelectHost: (filter: AutomationHostFilter) => void
  onRecoverHost: (
    action: AutomationHostRecoveryAction,
    entry?: AutomationHostCatalogEntry | null
  ) => void
  /** Both collections as one list in render order; the sort spans local and external rows. */
  sortedListItems: readonly AutomationListViewItem[]
  listSort: AutomationListSort | null
  onListSortChange: (field: AutomationListSortField) => void
  selectedRowKey: string | null
  selectedExternalKey: string | null
  relativeNow: number
  repoMap: ReadonlyMap<string, Repo>
  worktreeMap: ReadonlyMap<string, Worktree>
  repoForRow?: (row: AutomationListRow) => Repo | undefined
  worktreeForRow?: (row: AutomationListRow, repo: Repo | undefined) => Worktree | undefined
  projectHostSetups: readonly ProjectHostSetup[]
  sshConnectionStates: ReadonlyMap<string, Pick<SshConnectionState, 'status'>>
  sshStateByEnvironment?: ReadonlyMap<string, RuntimeEnvironmentSshBucket>
  runtimeStatusByEnvironmentId: ReadonlyMap<string, RuntimeEnvironmentStatus>
  hostTargetFor: (row: AutomationListRow) => AutomationHostTarget | null
  hostLabelById?: ReadonlyMap<string, string>
  isActionEnabled: (row: AutomationListRow, action: AutomationRowAction) => boolean
  needsMigration?: (row: AutomationListRow) => boolean
  externalActionKey: string | null
  selectAutomationRow: (rowKey: string | null) => void
  selectExternalKey: (externalKey: string | null) => void
  setActivePaneTab: (tab: AutomationPaneTab) => void
  runNow: (row: AutomationListRow) => void
  openEditDialog: (row: AutomationListRow) => void
  toggleAutomation: (row: AutomationListRow) => void
  reviewSkippedSetup?: (row: AutomationListRow, content: SetupTrustMismatch) => void
  requestDeleteAutomation: (row: AutomationListRow) => void
  requestExternalAction: (
    manager: ExternalAutomationManager,
    job: ExternalAutomationJob,
    action: ExternalAutomationAction,
    scope: ExternalAutomationScope
  ) => void
  openEditExternalDialog: (
    manager: ExternalAutomationManager,
    job: ExternalAutomationJob,
    scope: ExternalAutomationScope
  ) => void
  openCreateDialog: (template?: AutomationTemplate) => void
  onOpenDetail: () => void
}
