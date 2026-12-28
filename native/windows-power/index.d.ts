/** The system keeps running instead of idling to sleep; also honoured with no display session. */
export declare const POWER_REQUEST_SYSTEM: 1
/** The display stays on. Windows ignores it for a disconnected session. */
export declare const POWER_REQUEST_DISPLAY: 2
/** This process keeps running; holds the system awake only on Traditional Sleep (S3) machines. */
export declare const POWER_REQUEST_EXECUTION: 4

/** A held power request; opaque. Windows drops it when the process exits. */
export type PowerRequest = { readonly __brand: 'OrcaPowerRequest' }

/** Holds the POWER_REQUEST_* bits in `types`; `powercfg /requests` shows `reason`. Throws naming the failed Win32 call. */
export declare function acquirePowerRequest(reason: string, types: number): PowerRequest

/** Releases a held request; releasing one twice does nothing. */
export declare function releasePowerRequest(request: PowerRequest): void

/** Whether this machine sleeps through Modern Standby (S0 low power idle); null if unreadable. */
export declare function isModernStandbyCapable(): boolean | null

/**
 * Marks the process HighQoS (`enabled`) or restores the Windows default. Returns false, without
 * changing anything, when the pid's creation time differs from `creationTimeMs` (pid reuse) or on
 * any Win32 failure. Children do not inherit the setting.
 */
export declare function setProcessFullSpeed(
  pid: number,
  creationTimeMs: number,
  enabled: boolean
): boolean

/** Whether the process runs at full speed (no execution-speed throttling); null if unreadable. */
export declare function isProcessFullSpeed(pid: number): boolean | null

/** Whether this build exports `name`; a stale binary built before an export was added returns false. */
export declare function hasNativeExport(name: string): boolean
