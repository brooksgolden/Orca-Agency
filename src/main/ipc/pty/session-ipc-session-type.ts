import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { Store } from '../../persistence/loading-store/store'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import type { IPtyProvider } from '../../providers/pty/provider-contract'
import type { PtyModelRestoreReason } from '../../../shared/terminal/replay/pty-model-restore-marker'
import type {
  PtyDeliveryWriteOff,
  PtyRendererDeliveryStateReport
} from '../../../shared/terminal/pty/diagnostics/pty-renderer-delivery-health'
import type { PtyRendererDeliveryDebugSnapshot } from './delivery/debug'
import type { PtyProducerFlowController } from './delivery/pty-producer-flow-control'
import type { PtyPendingDataDrainQueue } from './delivery/pty-pending-data-drain-queue'
import type { RetainedHiddenPtyTail } from './delivery/pty-hidden-delivery-tail'
import type { PendingPtyData } from './delivery/pty-pending-data-drain-contract'
import type {
  PtyWindowHolderRegistry,
  MovePtyToWindowOptions,
  PtyWindowDeliverySlot
} from './delivery/pty-window-holder'
import type { PtyWritePayload } from './ipc/write-input'
import type {
  PtyDataPayload,
  PtyIpcSessionOptions,
  PtyRendererDelivery,
  SerializeResult
} from './session-types'

export type {
  PtyDataPayload,
  PtyIpcSessionOptions,
  PtyRendererDelivery,
  RendererPtyDeliveryAccounting,
  SerializeResult
} from './session-types'

export type PtyIpcSession = {
  ptyWindowHolders: PtyWindowHolderRegistry
  runtime?: OrcaRuntimeService
  store?: Store
  getSettings?: () => GlobalSettings
  options?: PtyIpcSessionOptions
  pendingData: PtyPendingDataDrainQueue
  rendererExitingPtyIds: Set<string>
  rendererCreditBeforeExitByPty: Map<string, boolean>
  rendererDeliveryRestoreNeededPtys: Set<string>
  pendingOverflowMarkedPtys: Set<string>
  trustedTerminalHandleEnv: Set<string>
  flushTimer: ReturnType<typeof setTimeout> | null
  pendingDataFlushActive: boolean
  pendingDataCreditReleasedDuringFlush: boolean
  rendererInFlightTotalChars: number
  pendingDroppedChars: number
  deliveryResyncRequestSerial: number
  lastAckReceivedAtMs: number | null
  peakPendingChars: number
  peakMaxPendingCharsByPty: number
  peakRendererInFlightChars: number
  peakMaxRendererInFlightCharsByPty: number
  ackGatedFlushSkipCount: number
  rendererLifecycleResetCount: number
  lastLifecycleResetClearedChars: number
  rendererDispatcherReadyForcedCount: number
  lastHiddenDropContradictionWarnAtMs: number
  pendingDataDropWarnedPtys: Set<string>
  producerFlowControl: PtyProducerFlowController
  backgroundedDeliverySyncByPty: Map<string, boolean>
  pendingHeldInputWriteByPty: Map<string, Promise<void>>
  announcedSpawnedIncarnationByPty: Map<
    string,
    {
      webContents: PtyRendererDelivery['webContents']
      lifecycleResetCount: number
      incarnationId: string
    }
  >
  syntheticKillExitPtyIds: Map<
    string,
    { cleanupTimer: NodeJS.Timeout; incarnationId: string | undefined }
  >
  retiredRejectedPtyIds: Map<string, NodeJS.Timeout>
  pendingSerializeRequests: Map<
    string,
    {
      resolve: (result: SerializeResult) => void
      timeout: NodeJS.Timeout
      expectedWebContents: PtyRendererDelivery['webContents']
    }
  >
  canSendPtyDataToRenderer: (
    id: string,
    options?: { interactive?: boolean },
    slot?: PtyWindowDeliverySlot | null
  ) => boolean
  schedulePendingDataFlush: (delayMs: number) => void
  flushPendingData: () => void
  sendPtyDataToRenderer: (
    id: string,
    payload: PtyDataPayload,
    slot?: PtyWindowDeliverySlot | null
  ) => boolean
  sendModelRestoreNeededMarker: (
    id: string,
    reason: PtyModelRestoreReason,
    markerSeq: number | undefined
  ) => boolean
  updateProducerFlowControl: (id: string) => void
  applyCumulativeAck: (
    id: string,
    processedChars: number,
    slot?: PtyWindowDeliverySlot | null
  ) => number
  readCurrentPtyRendererDeliveryDebugSnapshot: () => PtyRendererDeliveryDebugSnapshot
  clearDeliveryResyncProbe: (slot?: PtyWindowDeliverySlot | null) => void
  clearPendingPtyData: () => void
  deletePendingPtyData: (id: string) => void
  setPendingPtyData: (id: string, pending: PendingPtyData) => void
  clearDispatcherReadyWatchdog: (slot?: PtyWindowDeliverySlot | null) => void
  armDispatcherReadyWatchdog: (slot: PtyWindowDeliverySlot) => void
  acceptPtyDataForRenderer: (
    payload: {
      id: string
      data: string
      sequenceChars?: number
      transformed?: boolean
    },
    outputSeq: number | undefined
  ) => void
  sendPtyExitToRenderer: (payload: {
    id: string
    code: number
    incarnationId?: string
    hostLost?: true
  }) => void
  sendPtySpawnedToRenderer: (id: string) => void
  requestSerializedBuffer: (
    ptyId: string,
    opts?: { scrollbackRows?: number }
  ) => Promise<SerializeResult>
  shutdownProviderAndDetectExit: (
    provider: IPtyProvider,
    id: string,
    opts: { immediate?: boolean; keepHistory?: boolean; deadlineMs?: number }
  ) => Promise<boolean>
  rememberSyntheticKillExit: (id: string, incarnationId?: string) => void
  rememberRetiredRejectedPty: (id: string) => void
  consumeSyntheticKillExit: (id: string, incarnationId?: string) => boolean
  syncPtyBackgroundedDelivery: (id: string, caller: string) => void
  resyncBackgroundedDeliveriesAfterGateReset: () => void
  transitionHiddenRendererPtyDeliveryState: (
    id: string,
    hidden: boolean
  ) => {
    droppable: boolean
    droppedWhileHidden: boolean
    hiddenDropEpisode?: number
    restoreMarkerWithheld?: true
    hiddenTail?: RetainedHiddenPtyTail
    policyChanged: boolean
  }
  transitionSpawnHiddenRendererPtyDeliveryState: (id: string, hidden: boolean) => void
  rendererPtyIsKnownHidden: (id: string) => boolean
  schedulePendingDataAfterCreditReport: (creditedAny: boolean) => void
  writeOffLostRendererDelivery: (
    slot: PtyWindowDeliverySlot,
    report: PtyRendererDeliveryStateReport
  ) => PtyDeliveryWriteOff[]
  getRendererInFlightCharsForPty: (id: string, slot?: PtyWindowDeliverySlot | null) => number
  movePtyToWindow: (
    ptyId: string,
    targetWindow: PtyRendererDelivery | null,
    options?: MovePtyToWindowOptions
  ) => boolean
  setDefaultWindow: (window: PtyRendererDelivery | null | undefined) => PtyWindowDeliverySlot | null
  writePtyInput: (args: PtyWritePayload) => boolean | Promise<boolean>
  writePtyInputAccepted?: (args: PtyWritePayload) => boolean | Promise<boolean>
}
