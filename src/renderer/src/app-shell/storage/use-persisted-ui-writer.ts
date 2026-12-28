import { useEffect, useMemo } from 'react'
import { selectPersistedActiveView } from '../startup/active-view-persist'
import { useAppStore } from '../../store/index'
import { useAppStoreFields, useAppStoreKey } from '@/store/use-app-store-keys'
import { isWebClientLocation } from '../platform/web-client-location'
import {
  writeWebChatReadMarkEdits,
  type WebChatReadMarks
} from '@/web/preload-api/preferences/web-chat-read-mark-storage'
import { adoptChatReadMarkAliases } from '@/store/slices/agent-status/structured-sessions/chat-read-mark-aliases'
import type { WebUiApi } from '@/web/preload-api/preferences/web-ui-api'
import {
  sendDesktopPersistedUIUpdates,
  webHostOwnsActivityMarks
} from './persisted-ui-activity-mark-writes'
import { isMainWindow } from '@/lib/workspace/ownership/window-ownership-client'
import {
  capturePersistedUIWriteBaseline,
  diffPersistedUIWriteFields,
  PERSISTED_UI_WRITE_BASELINE_FIELDS,
  createPersistedUIWriteSelector,
  persistedUIWriteFieldsToWireUpdate,
  quarantineRejectedPersistedUIWriteFields,
  type PersistedUIWriteBaseline
} from '../../store/slices/ui/persisted-ui-write-baseline'

// Sends one patch through setWithAck (web's plain set swallows transport failures) and folds it
// into the baseline on ack, generation-guarded so a hydration mid-flight wins. A transport
// rejection folds nothing — the fields stay dirty for the next edit, never an automatic retry —
// but a host that refuses the keys outright would refuse them forever, so those are quarantined.
type PersistedUIWriteController = {
  activate: () => void
  send: (changed: Partial<PersistedUIWriteBaseline>) => void
  scheduleTrailing: () => void
  dispose: () => void
}

function createPersistedUIWriteController(): PersistedUIWriteController {
  let disposed = false
  let trailingTimer: number | null = null

  const scheduleTrailing = (): void => {
    if (disposed) {
      return
    }
    if (trailingTimer !== null) {
      window.clearTimeout(trailingTimer)
    }
    trailingTimer = window.setTimeout(() => {
      trailingTimer = null
      if (disposed) {
        return
      }
      const state = useAppStore.getState()
      if (Object.keys(state.persistedUIWriteInFlightCounts).length > 0) {
        return
      }
      const baseline = state.persistedUIWriteBaseline
      if (!baseline) {
        return
      }
      const trailing = diffPersistedUIWriteFields(capturePersistedUIWriteBaseline(state), baseline)
      if (Object.keys(trailing).length > 0) {
        controller.send(trailing)
      }
    }, 150)
  }

  const send = (changed: Partial<PersistedUIWriteBaseline>): void => {
    if (disposed) {
      return
    }
    const state = useAppStore.getState()
    const baseline = state.persistedUIWriteBaseline
    let marks: Partial<WebChatReadMarks> | undefined
    if (isWebClientLocation()) {
      const {
        activityClearedAtByPaneKey,
        manuallyUnreadTurnsByPaneKey,
        ...hostAndOtherLocalChanges
      } = changed
      // A host with its own mark store hears read marks from activity-mark-host-sync, per key and in its keys;
      // until its capabilities are known they wait here, so an older host's own reads are never overwritten whole.
      const hostOwnsMarks = webHostOwnsActivityMarks()
      if (
        hostAndOtherLocalChanges.acknowledgedAgentsByPaneKey &&
        baseline &&
        hostOwnsMarks !== false
      ) {
        const { acknowledgedAgentsByPaneKey } = hostAndOtherLocalChanges
        delete hostAndOtherLocalChanges.acknowledgedAgentsByPaneKey
        if (hostOwnsMarks) {
          useAppStore.setState({
            persistedUIWriteBaseline: { ...baseline, acknowledgedAgentsByPaneKey }
          })
        }
      }
      if (activityClearedAtByPaneKey || manuallyUnreadTurnsByPaneKey) {
        marks = {
          ...(activityClearedAtByPaneKey && { activityClearedAtByPaneKey }),
          ...(manuallyUnreadTurnsByPaneKey && { manuallyUnreadTurnsByPaneKey })
        }
      }
      changed = hostAndOtherLocalChanges
    }
    const fields = PERSISTED_UI_WRITE_BASELINE_FIELDS.filter((field) =>
      Object.hasOwn(changed, field)
    )
    if (fields.length === 0) {
      if (baseline && marks) {
        try {
          const persisted = writeWebChatReadMarkEdits(marks, baseline)
          useAppStore.setState({
            ...persisted,
            persistedUIWriteBaseline: { ...baseline, ...persisted }
          })
        } catch {
          // Leave local marks dirty when storage rejects the write.
        }
      }
      return
    }
    const sentAtGeneration = state.persistedUIWriteBaselineGeneration
    state.notePersistedUIWriteStarted(fields)
    let request: Promise<void>
    try {
      const updates = persistedUIWriteFieldsToWireUpdate(changed)
      if (baseline && marks) {
        const ui: Window['api']['ui'] & {
          setPersistedUIWithAck?: WebUiApi['setPersistedUIWithAck']
        } = window.api.ui
        const setPersistedUIWithAck = ui.setPersistedUIWithAck
        if (typeof setPersistedUIWithAck !== 'function') {
          throw new TypeError('Web UI persistence is unavailable')
        }
        const persisted = setPersistedUIWithAck.call(ui, updates, marks, baseline)
        request = persisted.request
        useAppStore.setState({
          ...persisted.marks,
          persistedUIWriteBaseline: { ...baseline, ...persisted.marks }
        })
      } else {
        request = sendDesktopPersistedUIUpdates(updates, baseline)
      }
    } catch {
      // Settle even synchronous failure so fields cannot stay pinned against hydration forever.
      useAppStore.getState().notePersistedUIWriteSettled(fields, null)
      return
    }
    // Use two-argument then so an ack-handler throw cannot trigger double settlement in the rejection branch.
    request.then(
      () => {
        const latest = useAppStore.getState()
        if (latest.persistedUIWriteBaselineGeneration === sentAtGeneration) {
          adoptChatReadMarkAliases(changed)
        }
        latest.notePersistedUIWriteSettled(fields, changed, { sentAtGeneration })
        scheduleTrailing()
      },
      (error: unknown) => {
        // An old host's strict schema rejects the whole batch on one unknown key; folding
        // those keys as-if-persisted stops them poisoning every later patch, and the
        // batch-mates they took down with them are re-sent by the trailing flush.
        const quarantined = quarantineRejectedPersistedUIWriteFields(error, changed)
        useAppStore
          .getState()
          .notePersistedUIWriteSettled(fields, quarantined, { sentAtGeneration })
        // Preserve a pending edit made during this round trip, but don't retry the
        // rejected patch itself: a terminal transport failure must not loop.
        const state = useAppStore.getState()
        const baseline = state.persistedUIWriteBaseline
        const dirty = baseline
          ? diffPersistedUIWriteFields(capturePersistedUIWriteBaseline(state), baseline)
          : {}
        const current = capturePersistedUIWriteBaseline(state)
        const changedDuringFlight = fields.some(
          (field) => !Object.is(current[field], changed[field])
        )
        const quarantinedFields = Object.keys(quarantined ?? {})
        const shouldRetry =
          changedDuringFlight ||
          PERSISTED_UI_WRITE_BASELINE_FIELDS.some(
            (field) =>
              Object.hasOwn(dirty, field) &&
              (!fields.includes(field) ||
                (quarantinedFields.length > 0 && !quarantinedFields.includes(field)))
          )
        if (shouldRetry) {
          scheduleTrailing()
        }
      }
    )
  }

  const controller: PersistedUIWriteController = {
    activate: () => {
      disposed = false
    },
    send,
    scheduleTrailing,
    dispose: () => {
      disposed = true
      if (trailingTimer !== null) {
        window.clearTimeout(trailingTimer)
        trailingTimer = null
      }
    }
  }
  return controller
}

// Mirrors the writer-owned preferences into the durable UI file as field-level diffs (STA-5781:
// whole-snapshot writes let a stale mirror clobber another client's fields). activeView stays
// off this debounced writer (#9002) so a view switch never schedules a durable-state write.
export function usePersistedUIWriter(): void {
  const controller = useMemo(() => createPersistedUIWriteController(), [])
  const persistedUIReady = useAppStoreKey('persistedUIReady')
  const activeView = useAppStoreFields(['activeView', 'appRailPreview'], selectPersistedActiveView)
  const selectUi = useMemo(() => createPersistedUIWriteSelector(), [])
  const ui = useAppStore(selectUi)
  useEffect(() => {
    controller.activate()
    return () => controller.dispose()
  }, [controller])
  useEffect(() => {
    // Diff against last hydration plus flushed writes; never echo unchanged remote fields. Read baseline via getState so broadcasts cannot rerender/rearm this debounce.
    const armBaseline = useAppStore.getState().persistedUIWriteBaseline
    if (!persistedUIReady || !armBaseline) {
      return
    }
    if (Object.keys(diffPersistedUIWriteFields(ui, armBaseline)).length === 0) {
      return
    }
    const timer = window.setTimeout(() => {
      // Rediff at fire time for intervening broadcasts; baseline is not an effect dependency so remote traffic cannot starve the timer.
      const state = useAppStore.getState()
      const baseline = state.persistedUIWriteBaseline
      if (!baseline) {
        return
      }
      const changed = diffPersistedUIWriteFields(capturePersistedUIWriteBaseline(state), baseline)
      if (Object.keys(changed).length === 0) {
        return
      }
      controller.send(changed)
    }, 150)

    return () => window.clearTimeout(timer)
  }, [controller, persistedUIReady, ui])

  // activeView uses a tiny profile preference rather than the multi-MB durable writer (#9002).
  // Secondary windows never overwrite main's saved top-level view.
  useEffect(() => {
    if (!persistedUIReady || !isMainWindow()) {
      return
    }
    void window.api.ui.set({ activeView })
  }, [activeView, persistedUIReady])
}
