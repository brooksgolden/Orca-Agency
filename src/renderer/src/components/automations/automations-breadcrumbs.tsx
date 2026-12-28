import React from 'react'
import { AutomationsPageBreadcrumb, type AutomationsCrumb } from './AutomationsPageBreadcrumb'

export function automationsBreadcrumbs(...items: (AutomationsCrumb | null)[]): React.ReactNode {
  return (
    <AutomationsPageBreadcrumb
      items={items.filter((item): item is AutomationsCrumb => item !== null)}
    />
  )
}
