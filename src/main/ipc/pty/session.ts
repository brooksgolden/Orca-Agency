import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { Store } from '../../persistence/loading-store/store'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import { PtyProducerFlowController } from './delivery/pty-producer-flow-control'
import { recordTerminalProducerFlowTransition } from '../crash-reporting/crash-reporting-renderer-breadcrumbs'
import { PtyPendingDataDrainQueue } from './delivery/pty-pending-data-drain-queue'
import { activeRendererPtys } from './delivery/visibility-state'
import {
  isHiddenPtyDeliveryGateEnabled,
  shouldDropHiddenRendererPtyData
} from './delivery/pty-hidden-delivery-gate'
import { PtyWindowHolderRegistry } from './delivery/pty-window-holder'
import type { PtyIpcSessionOptions, PtyRendererDelivery } from './session-types'
import { ptyOwnership } from './provider/ownership-state'
import { parseAppSshPtyId } from '../../../shared/remote-runtime/ssh/ssh-pty-id'
import { getRendererInFlightCharsForPty } from './delivery/accounting'
import { requestProducerFlow } from './session-producer-flow'

export type {
  PtyDataPayload,
  PtyIpcSessionOptions,
  PtyRendererDelivery,
  RendererPtyDeliveryAccounting,
  SerializeResult
} from './session-types'
import { unsetSessionFn } from './session-unset-fn'
import type { PtyIpcSession } from './session-ipc-session-type'
export type { PtyIpcSession } from './session-ipc-session-type'

export function createPtyIpcSession(args: {
  mainWindow?: PtyRendererDelivery
  runtime?: OrcaRuntimeService
  store?: Store
  getSettings?: () => GlobalSettings
  options?: PtyIpcSessionOptions
}): PtyIpcSession {
  const session: PtyIpcSession = {
    ptyWindowHolders: new PtyWindowHolderRegistry(args.mainWindow),
    runtime: args.runtime,
    store: args.store,
    getSettings: args.getSettings,
    options: args.options,
    pendingData: undefined as unknown as PtyPendingDataDrainQueue,
    rendererExitingPtyIds: new Set(),
    rendererCreditBeforeExitByPty: new Map(),
    rendererDeliveryRestoreNeededPtys: new Set(),
    pendingOverflowMarkedPtys: new Set(),
    trustedTerminalHandleEnv: new Set(),
    flushTimer: null,
    pendingDataFlushActive: false,
    pendingDataCreditReleasedDuringFlush: false,
    rendererInFlightTotalChars: 0,
    pendingDroppedChars: 0,
    deliveryResyncRequestSerial: 0,
    lastAckReceivedAtMs: null,
    peakPendingChars: 0,
    peakMaxPendingCharsByPty: 0,
    peakRendererInFlightChars: 0,
    peakMaxRendererInFlightCharsByPty: 0,
    ackGatedFlushSkipCount: 0,
    rendererLifecycleResetCount: 0,
    lastLifecycleResetClearedChars: 0,
    rendererDispatcherReadyForcedCount: 0,
    lastHiddenDropContradictionWarnAtMs: 0,
    pendingDataDropWarnedPtys: new Set(),
    producerFlowControl: new PtyProducerFlowController(
      {
        pauseProducer: (id) => requestProducerFlow(id, 'pauseProducer'),
        resumeProducer: (id) => requestProducerFlow(id, 'resumeProducer')
      },
      {
        onTransition: (transition) => {
          const accounting = session.ptyWindowHolders
            .resolveSlot(transition.id)
            ?.deliveryAccountingByPty.get(transition.id)
          const owner = ptyOwnership.get(transition.id)
          recordTerminalProducerFlowTransition(transition, {
            scope: typeof owner === 'string' || parseAppSshPtyId(transition.id) ? 'ssh' : 'local',
            rendererInFlightChars: accounting
              ? getRendererInFlightCharsForPty(session, transition.id)
              : null,
            msSinceLastRendererAck:
              accounting?.lastAckAtMs == null ? null : Date.now() - accounting.lastAckAtMs
          })
        }
      }
    ),
    backgroundedDeliverySyncByPty: new Map(),
    pendingHeldInputWriteByPty: new Map(),
    announcedSpawnedIncarnationByPty: new Map(),
    syntheticKillExitPtyIds: new Map(),
    retiredRejectedPtyIds: new Map(),
    pendingSerializeRequests: new Map(),
    canSendPtyDataToRenderer: unsetSessionFn,
    schedulePendingDataFlush: unsetSessionFn,
    flushPendingData: unsetSessionFn,
    sendPtyDataToRenderer: unsetSessionFn,
    sendModelRestoreNeededMarker: unsetSessionFn,
    updateProducerFlowControl: unsetSessionFn,
    applyCumulativeAck: unsetSessionFn,
    readCurrentPtyRendererDeliveryDebugSnapshot: unsetSessionFn,
    clearDeliveryResyncProbe: unsetSessionFn,
    clearPendingPtyData: unsetSessionFn,
    deletePendingPtyData: unsetSessionFn,
    setPendingPtyData: unsetSessionFn,
    clearDispatcherReadyWatchdog: unsetSessionFn,
    armDispatcherReadyWatchdog: unsetSessionFn,
    acceptPtyDataForRenderer: unsetSessionFn,
    sendPtyExitToRenderer: unsetSessionFn,
    sendPtySpawnedToRenderer: unsetSessionFn,
    requestSerializedBuffer: unsetSessionFn,
    shutdownProviderAndDetectExit: unsetSessionFn,
    rememberSyntheticKillExit: unsetSessionFn,
    rememberRetiredRejectedPty: unsetSessionFn,
    consumeSyntheticKillExit: unsetSessionFn,
    syncPtyBackgroundedDelivery: unsetSessionFn,
    resyncBackgroundedDeliveriesAfterGateReset: unsetSessionFn,
    transitionHiddenRendererPtyDeliveryState: unsetSessionFn,
    transitionSpawnHiddenRendererPtyDeliveryState: unsetSessionFn,
    rendererPtyIsKnownHidden: unsetSessionFn,
    schedulePendingDataAfterCreditReport: unsetSessionFn,
    writeOffLostRendererDelivery: unsetSessionFn,
    getRendererInFlightCharsForPty: unsetSessionFn,
    movePtyToWindow: unsetSessionFn,
    setDefaultWindow: unsetSessionFn,
    writePtyInput: unsetSessionFn
  }

  session.pendingData = new PtyPendingDataDrainQueue(
    (id) => {
      const runnableLane = activeRendererPtys.has(id) ? 'active' : 'background'
      // Hidden delivery can retire even when renderer credit is exhausted.
      if (shouldDropHiddenRendererPtyData(id, session.getSettings?.())) {
        return runnableLane
      }
      const slot = session.ptyWindowHolders.resolveLiveSlot(id)
      if (
        !slot ||
        !slot.dispatcherReady ||
        !session.canSendPtyDataToRenderer(id, { interactive: activeRendererPtys.has(id) }, slot)
      ) {
        return 'blocked'
      }
      return runnableLane
    },
    () => isHiddenPtyDeliveryGateEnabled(session.getSettings?.())
  )

  return session
}
