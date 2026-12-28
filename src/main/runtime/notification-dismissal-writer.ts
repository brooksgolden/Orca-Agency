import { existsSync } from 'node:fs'
import type { Worker } from 'node:worker_threads'
import {
  currentWorkerEntryLayout,
  resolveWorkerThreadEntryPath
} from '../worker-threads/worker-thread-entry-path'
import { WorkerThreadRequestQueue } from '../worker-threads/worker-thread-request-queue'
import type { WorkerThreadFactory } from '../worker-threads/lazy-worker-thread-host'
import { spawnWorkerThread } from '../worker-threads/worker-thread-spawn'

export type NotificationDismissalWriteRequest = { id: number; path: string; value: unknown }
export type NotificationDismissalWriteResponse = { id: number; ok: boolean; error?: string }
// flush() may make one retry. Keep both attempts inside the shared 20-second quit barrier.
export const NOTIFICATION_DISMISSAL_WRITE_TIMEOUT_MS = 7_500

function defaultWorkerFactory(): Worker {
  const entry = resolveWorkerThreadEntryPath(
    currentWorkerEntryLayout(__dirname),
    'notification-dismissal-worker-entry.js'
  )
  if (!existsSync(entry)) {
    throw new Error('Notification dismissal writer entry is missing')
  }
  return spawnWorkerThread(entry, { name: 'orca-notification-dismissal-writer' })
}

/** Preserve secure-file's ACL-before-publish contract while its Windows commands run off main. */
export function createNotificationDismissalWriter(
  factory: WorkerThreadFactory = defaultWorkerFactory
): (path: string, value: unknown) => Promise<void> {
  const queue = new WorkerThreadRequestQueue<
    NotificationDismissalWriteRequest,
    NotificationDismissalWriteResponse
  >({
    factory,
    idleTeardownMs: 60_000,
    maxConsecutiveDeaths: 1,
    queueCap: {
      maxQueuedCalls: 2,
      describeFull: () => 'Notification dismissal writer queue is full'
    },
    createUnavailableError: (message) => new Error(message),
    describeTimeout: () => 'Notification dismissal persistence timed out',
    describeExit: (code) => `Notification dismissal writer exited (${code})`,
    describeCrashLoop: () => 'Notification dismissal writer failed repeatedly',
    onUnavailable: () => console.warn('[notifications] Background dismissal writer unavailable')
  })
  return async (path, value) => {
    const response = await queue.dispatch(
      (id) => ({ id, path, value }),
      NOTIFICATION_DISMISSAL_WRITE_TIMEOUT_MS
    )
    if (!response.ok) {
      throw new Error(response.error ?? 'Notification dismissal write failed')
    }
  }
}

const sharedWriter = createNotificationDismissalWriter()
export const writeNotificationDismissals = sharedWriter
