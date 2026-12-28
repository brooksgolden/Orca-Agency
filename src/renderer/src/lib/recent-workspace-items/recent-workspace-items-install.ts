import { useAppStore } from '@/store'
import { createRecentWorkspaceItemsRecorder } from './recent-workspace-items-recorder'

export function installRecentWorkspaceItemsRecorder(): () => void {
  return createRecentWorkspaceItemsRecorder({
    subscribe: (listener) => useAppStore.subscribe((state, previous) => listener(state, previous)),
    storage: window.localStorage
  })
}
