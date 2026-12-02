import React from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { PegolottiSupplierDirectoryEntry } from '../../../../shared/pegolotti'
import { useTranslate } from '@/i18n/use-translate'
import { AutomationsPageFrame } from './AutomationsPageFrame'
import type { AutomationsPageController } from './use-automations-page-controller'
import { AutomationsListPanel } from './listing/AutomationsListPanel'
import { nextAutomationListSort } from './listing/automation-list-view'

export function AutomationsPageListPanel({
  controller,
  suppliers,
  nav,
  onOpenDetail
}: {
  controller: AutomationsPageController
  suppliers: readonly PegolottiSupplierDirectoryEntry[]
  nav: React.ReactNode
  onOpenDetail: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const {
    store,
    local,
    list,
    destination,
    pageRefresh,
    runActions,
    editorActions,
    managementActions,
    externalActions,
    presentation
  } = controller
  const {
    projectHostSetups,
    repoMap,
    worktreeMap,
    sshConnectionStates,
    sshStateByEnvironment,
    runtimeStatusByEnvironmentId
  } = store
  const {
    listSearchQuery,
    setListSearchQuery,
    listFilter,
    setListFilter,
    relativeNow,
    externalActionKey,
    setActivePaneTab,
    isLoading
  } = local
  const {
    hostCatalog,
    hasListItems,
    hasFilteredListItems,
    isListSearchQueryTooLarge,
    selectedRow,
    selectedExternal,
    searchCounts
  } = list
  const onListFilterChange = (next: typeof listFilter): void => {
    setListFilter(
      list.localOnly
        ? { ...next, hostStableKeys: listFilter.hostStableKeys, agentIds: listFilter.agentIds }
        : next
    )
    if (
      !list.localOnly &&
      next.hostStableKeys !== listFilter.hostStableKeys &&
      hostCatalog.resolution.effective.kind !== 'all'
    ) {
      hostCatalog.selectHost({ kind: 'all' })
    }
  }
  return (
    <AutomationsPageFrame
      nav={nav}
      bodyScroll="content"
      actions={() => (
        <Button
          type="button"
          size="sm"
          onClick={() => editorActions.openCreateDialog()}
          disabled={!destination.canCreateAutomation}
          data-contextual-tour-target="automations-create"
        >
          <Plus className="size-4" />
          {t('auto.components.automations.AutomationsPage.newAutomation', 'New Automation')}
        </Button>
      )}
    >
      <AutomationsListPanel
        suppliers={suppliers}
        hasListItems={hasListItems}
        hasFilteredListItems={hasFilteredListItems}
        listSearchQuery={listSearchQuery}
        isListSearchQueryTooLarge={isListSearchQueryTooLarge}
        onListSearchQueryChange={setListSearchQuery}
        listFilter={list.effectiveListFilter}
        onListFilterChange={onListFilterChange}
        searchCounts={{
          ...searchCounts,
          hostRowCount: list.visibleRows.length + list.externalAutomationEntries.length
        }}
        hostCatalog={hostCatalog}
        isPegolotti={list.isPegolotti}
        localOnly={list.localOnly}
        externalManagersUncheckedNotice={list.externalManagersUncheckedNotice}
        onSelectHost={hostCatalog.selectHost}
        onRecoverHost={(action, entry) => {
          hostCatalog.recover(action, entry)
          if (action === 'retry') {
            void pageRefresh.refresh()
          }
        }}
        sortedListItems={list.sortedListItems}
        listSort={local.listSort}
        onListSortChange={(field) =>
          local.setListSort(nextAutomationListSort(local.listSort, field))
        }
        selectedRowKey={selectedRow?.key ?? null}
        selectedExternalKey={local.selectedExternalKey}
        selectedExternal={selectedExternal}
        relativeNow={relativeNow}
        repoMap={repoMap}
        worktreeMap={worktreeMap}
        repoForRow={store.repoForRow}
        worktreeForRow={store.worktreeForRow}
        projectHostSetups={projectHostSetups}
        sshConnectionStates={sshConnectionStates}
        sshStateByEnvironment={sshStateByEnvironment}
        runtimeStatusByEnvironmentId={runtimeStatusByEnvironmentId}
        hostTargetFor={destination.automationHostTargetFor}
        hostLabelById={presentation.hostLabelById}
        isActionEnabled={destination.isAutomationRowActionEnabled}
        needsMigration={(row) => !!destination.rowRecoveryHost(row.key)?.servedBy}
        externalActionKey={externalActionKey}
        selectAutomationRow={list.selectAutomationRow}
        selectExternalKey={local.selectExternalKey}
        setActivePaneTab={setActivePaneTab}
        runNow={(row) => void runActions.runNow(row)}
        openEditDialog={(row) => void editorActions.openEditDialog(row)}
        toggleAutomation={(row) => void managementActions.toggleAutomation(row)}
        reviewSkippedSetup={managementActions.reviewSkippedSetup}
        requestDeleteAutomation={managementActions.requestDeleteAutomation}
        requestExternalAction={externalActions.requestExternalAction}
        openCreateDialog={editorActions.openCreateDialog}
        onOpenDetail={onOpenDetail}
        onRefresh={() => {
          hostCatalog.refreshHosts()
          void pageRefresh.refresh()
        }}
        isRefreshing={isLoading}
      />
    </AutomationsPageFrame>
  )
}
