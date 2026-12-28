export type {
  PtyDataPayload,
  PtyIpcSessionOptions,
  PtyRendererDelivery,
  RendererPtyDeliveryAccounting,
  SerializeResult
} from './session-types'

export const unsetSessionFn = (): never => {
  throw new Error('pty ipc session function used before wiring')
}
