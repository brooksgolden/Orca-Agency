import React, { useRef } from 'react'
import { RailPageBody, RAIL_PAGE_GUTTER_X, RailPageScroll } from '@/components/rail-page/RailPage'
import { RailPageToolbar } from '@/components/rail-page/RailPageToolbar'
import type { AutomationRun } from '../../../../../shared/automations/history/automation-run'

import {
  createAutomationListEnterHandler,
  getAutomationListArrowNavigationTarget,
  type AutomationListArrowKey
} from './automation-list-keyboard-navigation'
import { AutomationListFilterPills } from './AutomationListFilterMenu'
import { isAutomationListFilterActive } from './automation-list-view'
import { automationHostFilterStableKey } from '../../../../../shared/automations/ownership/automation-host-filter'
import { AutomationListLocalRow } from './AutomationListLocalRow'
import { AutomationListExternalRow } from './AutomationListExternalRow'
import {
  AutomationHostFilterNotice,
  AutomationHostLoadSummary
} from '../hosts/AutomationHostFilterNotice'
import { AutomationListEmptyView } from './AutomationListEmptyView'
import {
  offersAutomationTemplates,
  resolveAutomationListEmptyState
} from './automation-list-empty-state'
import { automationHostFilterMenu } from '../hosts/automation-host-filter-entries'
import { useAutomationListFocusRecovery } from './use-automation-list-focus-recovery'
import { useTranslate } from '@/i18n/use-translate'
import { AutomationTemplateEmptyState } from '../authoring/AutomationTemplateEmptyState'
import { AutomationListTableHeader } from './AutomationListTableHeader'
import { AutomationListToolbar } from './AutomationListToolbar'
import { AutomationListGroupSection } from './AutomationListGroupSection'
import { useAutomationListGroups } from './use-automation-list-groups'
import { LIST_TABLE_SCROLL_EDGE_SENTINEL_CLASS } from '@/lib/list-interaction/list-table-layout'
import { useScrolledUnder } from '@/lib/list-interaction/use-scrolled-under'
import { AUTOMATIONS_FLUSH_TABS_CLASS } from '../use-automations-list-chrome'

import type { AutomationsListPanelProps } from './automations-list-panel-props'
export type { AutomationsListPanelProps } from './automations-list-panel-props'

const EMPTY_AUTOMATION_RUNS: ReadonlyMap<string, AutomationRun> = new Map()
export function AutomationsListPanel(props: AutomationsListPanelProps): React.JSX.Element {
  const t = useTranslate()
  const {
    tabs,
    notice,
    hasListItems,
    hasFilteredListItems,
    listSearchQuery,
    isListSearchQueryTooLarge,
    onListSearchQueryChange,
    listFilter,
    onListFilterChange,
    searchCounts,
    hostCatalog,
    uncheckedHostsLine,
    onSelectHost,
    onRecoverHost,
    sortedListItems,
    listSort,
    onListSortChange,
    selectedRowKey,
    selectedExternalKey,
    relativeNow,
    repoMap,
    repoForRow,
    sshConnectionStates,
    hostLabelById,
    needsMigration,
    externalActionKey,
    selectAutomationRow,
    selectExternalKey,
    setActivePaneTab,
    openCreateDialog,
    onOpenDetail
  } = props
  const listRef = useRef<HTMLDivElement>(null)
  // Use the Filters toolbar as focus fallback now that it owns host controls.
  const toolbarRef = useRef<HTMLDivElement>(null)
  const pendingKeyboardScrollRef = useRef(false)
  const [sentinel, scrolledUnder] = useScrolledUnder()
  const { groups, showHost, orderedItems } = useAutomationListGroups({
    sortedListItems,
    needsMigration,
    repoForRow,
    repoMap,
    hostLabelById
  })
  const rowKeys = React.useMemo(
    () => orderedItems.filter((item) => item.kind === 'local').map((item) => item.id),
    [orderedItems]
  )
  const visibleItems = React.useMemo(
    () => orderedItems.map((item) => ({ kind: item.kind, id: item.id })),
    [orderedItems]
  )
  useAutomationListFocusRecovery({
    rowKeys,
    containerRef: listRef,
    fallbackRef: toolbarRef
  })
  const handleSearchArrowNavigate = React.useCallback(
    (key: AutomationListArrowKey) => {
      const next = getAutomationListArrowNavigationTarget({
        items: visibleItems,
        selectedId: selectedRowKey,
        selectedExternalKey,
        key
      })
      if (!next) {
        return
      }
      const alreadySelected =
        next.kind === 'local'
          ? selectedExternalKey === null && selectedRowKey === next.id
          : selectedExternalKey === next.id
      if (alreadySelected) {
        listRef.current
          ?.querySelector('[data-current="true"]')
          ?.scrollIntoView({ block: 'nearest' })
        return
      }
      pendingKeyboardScrollRef.current = true
      if (next.kind === 'local') {
        selectExternalKey(null)
        selectAutomationRow(next.id)
      } else {
        selectAutomationRow(null)
        selectExternalKey(next.id)
        setActivePaneTab('overview')
      }
    },
    [
      selectAutomationRow,
      selectExternalKey,
      selectedExternalKey,
      selectedRowKey,
      setActivePaneTab,
      visibleItems
    ]
  )
  const handleSearchEnter = createAutomationListEnterHandler({
    items: visibleItems,
    selectedId: selectedRowKey,
    selectedExternalKey,
    selectAutomationRow,
    selectExternalKey,
    setActivePaneTab,
    onOpenDetail
  })
  React.useEffect(() => {
    if (!pendingKeyboardScrollRef.current) {
      return
    }
    pendingKeyboardScrollRef.current = false
    listRef.current?.querySelector('[data-current="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [selectedExternalKey, selectedRowKey])
  const listFilterActive = isAutomationListFilterActive(listFilter)
  // A leftover single-host query scope from before hosts moved into the Filters menu.
  const legacyScopeStableKey = automationHostFilterStableKey(hostCatalog.resolution.effective)
  const { entries: hostEntries, hostKeysWithRows } = hostCatalog
  const hostFilterMenu = React.useMemo(
    () =>
      automationHostFilterMenu({
        entries: hostEntries,
        hostKeysWithRows,
        selectedKeys: listFilter.hostStableKeys,
        legacyScopeKey: legacyScopeStableKey,
        t
      }),
    [hostEntries, hostKeysWithRows, listFilter.hostStableKeys, legacyScopeStableKey, t]
  )
  const emptyStateInput = {
    resolution: hostCatalog.resolution,
    ...searchCounts,
    filterActive: listFilterActive
  }
  const emptyState = resolveAutomationListEmptyState(emptyStateInput, t)
  const selectLocalRow = React.useCallback(
    (rowKey: string) => {
      selectExternalKey(null)
      selectAutomationRow(rowKey)
      onOpenDetail()
    },
    [onOpenDetail, selectAutomationRow, selectExternalKey]
  )
  const selectExternalRow = React.useCallback(
    (entryKey: string) => {
      selectAutomationRow(null)
      selectExternalKey(entryKey)
      setActivePaneTab('overview')
      onOpenDetail()
    },
    [onOpenDetail, selectAutomationRow, selectExternalKey, setActivePaneTab]
  )
  const rowProps = {
    capturedOwners: hostCatalog.rows.capturedOwners,
    lastRunByAutomationId: EMPTY_AUTOMATION_RUNS,
    relativeNow,
    repoMap,
    worktreeMap: props.worktreeMap,
    repoForRow,
    worktreeForRow: props.worktreeForRow,
    projectHostSetups: props.projectHostSetups,
    sshConnectionStates,
    sshStateByEnvironment: props.sshStateByEnvironment,
    runtimeStatusByEnvironmentId: props.runtimeStatusByEnvironmentId,
    hostTargetFor: props.hostTargetFor,
    hostLabelById,
    isActionEnabled: props.isActionEnabled,
    needsMigration,
    showHost,
    onSelect: selectLocalRow,
    onRunNow: props.runNow,
    onEdit: props.openEditDialog,
    onToggle: props.toggleAutomation,
    onDelete: props.requestDeleteAutomation,
    onReviewSetup: props.reviewSkippedSetup
  }

  return (
    <>
      <RailPageToolbar
        start={tabs}
        className={AUTOMATIONS_FLUSH_TABS_CLASS}
        endRef={toolbarRef}
        end={
          <AutomationListToolbar
            listSearchQuery={listSearchQuery}
            isListSearchQueryTooLarge={isListSearchQueryTooLarge}
            onListSearchQueryChange={onListSearchQueryChange}
            onSearchArrowNavigate={handleSearchArrowNavigate}
            onSearchEnter={handleSearchEnter}
            listFilter={listFilter}
            onListFilterChange={onListFilterChange}
            hostEntries={hostFilterMenu.hosts}
          />
        }
      />
      <div className={RAIL_PAGE_GUTTER_X}>
        {notice}
        {listFilterActive || legacyScopeStableKey !== null ? (
          <div className="flex flex-wrap items-center gap-1.5 py-2">
            <AutomationListFilterPills
              filter={listFilter}
              onChange={onListFilterChange}
              hostLabel={hostFilterMenu.selectedLabel}
              onClearHost={() => {
                onListFilterChange({ ...listFilter, hostStableKeys: [] })
                onSelectHost({ kind: 'all' })
              }}
            />
          </div>
        ) : null}
        <AutomationHostFilterNotice
          resolution={hostCatalog.resolution}
          onRecover={(action) => onRecoverHost(action)}
          className="mb-2"
        />
        <AutomationHostLoadSummary {...hostCatalog.loadCounts} />
        {uncheckedHostsLine(toolbarRef)}
      </div>
      <RailPageBody>
        <RailPageScroll
          ref={listRef}
          data-contextual-tour-target="automations-list"
          className="scrollbar-sleek min-h-0 flex-1 overflow-auto"
        >
          <div ref={sentinel} aria-hidden className={LIST_TABLE_SCROLL_EDGE_SENTINEL_CLASS} />
          {hasFilteredListItems ? (
            <div className="min-w-full w-fit">
              <AutomationListTableHeader
                sort={listSort}
                onSort={onListSortChange}
                showHost={showHost}
                scrolledUnder={scrolledUnder}
              />
              {groups.map((group, groupIndex) => (
                <AutomationListGroupSection
                  key={group.id}
                  group={group}
                  isFirst={groupIndex === 0}
                  renderItem={(item) =>
                    item.kind === 'local' ? (
                      <AutomationListLocalRow
                        key={item.id}
                        {...rowProps}
                        row={item.row}
                        isSelected={selectedExternalKey === null && selectedRowKey === item.row.key}
                      />
                    ) : (
                      <AutomationListExternalRow
                        key={item.id}
                        entry={item.entry}
                        showHost={showHost}
                        isSelected={selectedExternalKey === item.entry.key}
                        relativeNow={relativeNow}
                        sshConnectionStates={sshConnectionStates}
                        externalActionKey={externalActionKey}
                        onSelect={selectExternalRow}
                        onRequestAction={props.requestExternalAction}
                        onEdit={props.openEditExternalDialog}
                      />
                    )
                  }
                />
              ))}
            </div>
          ) : (
            <AutomationListEmptyView
              {...emptyStateInput}
              onRecover={(action) => onRecoverHost(action)}
            />
          )}

          {offersAutomationTemplates(emptyState, hasListItems) ? (
            <AutomationTemplateEmptyState onOpenCreate={openCreateDialog} />
          ) : null}
        </RailPageScroll>
      </RailPageBody>
    </>
  )
}
