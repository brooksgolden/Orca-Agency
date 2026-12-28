import { createPreviewSnapshotUnavailableRetry } from '../../../dashboard-popout/preview-snapshot-unavailable-retry'
import { parseAppSshPtyId } from '../../../../../../shared/remote-runtime/ssh/ssh-pty-id'
import type {
  TerminalPreviewConnectResult,
  TerminalPreviewDataPayload
} from '../../../../../../shared/terminal/replay/terminal-preview'

const PREVIEW_SCROLLBACK_ROWS = 24
const RESYNC_RETRY_DELAY_MS = 150
const STALE_GRID_SNAPSHOT_RETRY_MS = 300
type Data = Extract<TerminalPreviewDataPayload, { type: 'data' }>

export function subscribeToPreview(
  api: typeof window.api.terminalPreview,
  ptyId: string,
  view: {
    replay(connection: TerminalPreviewConnectResult, replace: boolean): void
    write(data: string, done: () => void, live?: boolean): void
    resetGrid(): void
    unavailable(exited?: boolean): void
    available?(): void
    /** A snapshot request is starting; targets captured against the current frame are now stale. */
    refreshing?(): void
    /** Asked after each replay; true re-requests the snapshot once the runtime has had time to settle. */
    needsFreshGrid?(snapshot: NonNullable<TerminalPreviewConnectResult['snapshot']>): boolean
  },
  options?: { surfaceId?: string; detach?: () => void }
): () => void {
  let disposed = false
  let delivery = 0
  let refreshing = false
  let refreshAgain = false
  let initialized = false
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  const pending: Data[] = []
  const snapshotRetry = createPreviewSnapshotUnavailableRetry({
    retry: () => {
      if (!disposed) {
        void refresh()
      }
    },
    showUnavailable: () => view.unavailable(false)
  })

  function cancelRetry(): void {
    clearTimeout(retryTimer)
    retryTimer = undefined
  }

  function writeLive(payload: Data): void {
    const source = delivery
    view.write(
      payload.data,
      () => {
        if (!disposed && source === delivery) {
          void api.ack(ptyId, payload.bytes, options?.surfaceId)
        }
      },
      true
    )
  }

  async function refresh(): Promise<void> {
    if (refreshing) {
      refreshAgain = true
      return
    }
    const source = delivery
    refreshing = true
    view.refreshing?.()
    const connection = await api
      .connect(ptyId, {
        scrollbackRows: PREVIEW_SCROLLBACK_ROWS,
        ...(options?.surfaceId ? { surfaceId: options.surfaceId } : {})
      })
      .catch(() => null)
    if (disposed || source !== delivery) {
      return
    }
    refreshing = false
    if (!connection?.snapshot) {
      if (options && connection?.liveness !== 'exited' && parseAppSshPtyId(ptyId) === null) {
        snapshotRetry.noteUnavailable(initialized)
        return
      }
      dispose()
      view.unavailable(connection?.liveness === 'exited')
      return
    }
    snapshotRetry.noteAvailable()
    view.available?.()
    if (!connection.resyncRequired) {
      cancelRetry()
    }
    view.replay(connection, initialized)
    initialized = true
    const needsFreshGrid = view.needsFreshGrid?.(connection.snapshot) ?? false
    for (const payload of pending.splice(0)) {
      writeLive(payload)
    }
    if (connection.resyncRequired || refreshAgain) {
      refreshAgain = false
      // Drain replay before replacing the frame. Rate-limit repeated snapshot overflow.
      view.write('', () => {
        if (disposed || source !== delivery || retryTimer) {
          return
        }
        if (connection.resyncRequired) {
          retryTimer = setTimeout(() => {
            retryTimer = undefined
            void refresh()
          }, RESYNC_RETRY_DELAY_MS)
        } else {
          void refresh()
        }
      })
    } else if (needsFreshGrid && !retryTimer) {
      retryTimer = setTimeout(() => {
        retryTimer = undefined
        void refresh()
      }, STALE_GRID_SNAPSHOT_RETRY_MS)
    }
  }

  const offDelivery = api.onDeliveryChanged?.((available) => {
    // A retired document owns all outstanding snapshot completions and output credits.
    delivery++
    refreshing = false
    refreshAgain = false
    pending.length = 0
    cancelRetry()
    view.resetGrid()
    if (available && !disposed) {
      void refresh()
    }
  })
  const offData = api.onData((payload) => {
    if (
      payload.ptyId !== ptyId ||
      disposed ||
      (options?.surfaceId && payload.surfaceId !== options.surfaceId)
    ) {
      return
    }
    if (payload.type === 'resync') {
      void refresh()
    } else if (initialized) {
      writeLive(payload)
    } else {
      pending.push(payload)
    }
  })
  void refresh()

  function dispose(): void {
    if (!disposed) {
      disposed = true
      cancelRetry()
      snapshotRetry.dispose()
      offDelivery?.()
      offData()
      if (options?.detach) {
        options.detach()
      } else {
        void api.unsubscribe(ptyId, options?.surfaceId)
      }
    }
  }
  return dispose
}
