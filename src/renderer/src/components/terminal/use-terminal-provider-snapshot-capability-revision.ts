import { useSyncExternalStore } from 'react'
import {
  getTerminalProviderSnapshotCapabilityRevision,
  subscribeTerminalProviderSnapshotCapability
} from './provider-snapshots/terminal-provider-capability-revision'

export function useTerminalProviderSnapshotCapabilityRevision(): number {
  return useSyncExternalStore(
    subscribeTerminalProviderSnapshotCapability,
    getTerminalProviderSnapshotCapabilityRevision,
    getTerminalProviderSnapshotCapabilityRevision
  )
}
