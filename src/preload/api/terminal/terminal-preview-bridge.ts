import { ORCA_DESKTOP_CORE_OWNER_IS_BACKEND as direct } from '../../../shared/backend/desktop-core-owner-switch'
import {
  backendUsageTransport,
  onPortOpen,
  sendStream,
  unsubscribePreview,
  detachPreviews
} from '../../usage/backend-port-client'
import { invokePty, subscribeToPty } from './pty-direct-port-bridge'
import type {
  TerminalPreviewConnectOptions,
  TerminalPreviewConnectResult,
  TerminalPreviewDataPayload
} from '../../../shared/terminal/replay/terminal-preview'
import type { PreloadApi } from '../../api-types'

// MessagePort clones synchronously, so successive ACKs can reuse both objects.
const ackFrame = {
  t: 'tp' as const,
  c: 'terminalPreview:ack',
  p: { ptyId: '', bytes: 0, surfaceId: undefined as string | undefined }
}

export const terminalPreviewApi = {
  connect: (
    ptyId: string,
    opts?: TerminalPreviewConnectOptions
  ): Promise<TerminalPreviewConnectResult> =>
    invokePty('terminalPreview:connect', {
      ptyId,
      opts: { scrollbackRows: opts?.scrollbackRows },
      surfaceId: opts?.surfaceId
    }),
  input: (ptyId: string, data: string): Promise<boolean> =>
    invokePty('terminalPreview:input', { ptyId, data }),
  fit: (
    ptyId: string,
    cols: number,
    rows: number,
    surfaceId?: string
  ): Promise<{ cols: number; rows: number } | null> =>
    invokePty('terminalPreview:fit', { ptyId, cols, rows, surfaceId }),
  ack: (ptyId: string, bytes: number, surfaceId?: string): void | Promise<void> => {
    if (!direct) {
      return invokePty<void>('terminalPreview:ack', { ptyId, bytes, surfaceId })
    }
    ackFrame.p.ptyId = ptyId
    ackFrame.p.bytes = bytes
    ackFrame.p.surfaceId = surfaceId
    sendStream(ackFrame)
  },
  unsubscribe: (ptyId: string, surfaceId?: string): Promise<void> =>
    direct
      ? unsubscribePreview(ptyId, surfaceId)
      : invokePty('terminalPreview:unsubscribe', { ptyId, surfaceId }),
  detach: (ptyIds: string[], surfaceId?: string): Promise<void> =>
    direct
      ? detachPreviews(ptyIds, surfaceId)
      : invokePty('terminalPreview:detach', { ptyIds, surfaceId }),
  onData: (callback: (payload: TerminalPreviewDataPayload) => void): (() => void) =>
    subscribeToPty('terminalPreview:data', callback),
  ...(direct ? { onDeliveryChanged } : {})
} satisfies PreloadApi['terminalPreview']

function onDeliveryChanged(listener: (available: boolean) => void): () => void {
  let interrupted = false
  const offConnection = backendUsageTransport.onConnectionChanged((connected, detail) => {
    if (!connected && !detail?.initial && !interrupted) {
      interrupted = true
      listener(false)
    }
  })
  const offOpen = onPortOpen(() => {
    if (interrupted) {
      interrupted = false
      listener(true)
    }
  })
  return () => {
    offConnection()
    offOpen()
  }
}
