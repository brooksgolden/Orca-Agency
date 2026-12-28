import React from 'react'
import { AutomationOwnerConflictNotice } from './hosts/AutomationOwnerConflictNotice'
import type { AutomationsPageController } from './use-automations-page-controller'

/** Owner-conflict notice shown above the automations page content, or null when there is none. */
export function renderAutomationOwnerNotice({
  ownerAction,
  hostCatalog,
  pageRefresh,
  setOwnerAction
}: {
  ownerAction: AutomationsPageController['local']['ownerAction']
  hostCatalog: AutomationsPageController['list']['hostCatalog']
  pageRefresh: AutomationsPageController['pageRefresh']
  setOwnerAction: AutomationsPageController['local']['setOwnerAction']
}): React.ReactNode {
  return ownerAction?.notice ? (
    <AutomationOwnerConflictNotice
      notice={ownerAction.notice}
      className="mt-3"
      onRecover={(action) => {
        setOwnerAction(null)
        hostCatalog.recover(action, ownerAction.host)
        if (action === 'retry') {
          void pageRefresh.refresh()
        }
      }}
      onDismiss={() => setOwnerAction(null)}
    />
  ) : null
}
