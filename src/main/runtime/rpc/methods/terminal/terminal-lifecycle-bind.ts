import { bindTerminalToCallingWorker } from '../../../orchestration/workers/lifecycle/worker-created-terminal-owner'

export function bindCreatedTerminal(...args: Parameters<typeof bindTerminalToCallingWorker>): void {
  try {
    bindTerminalToCallingWorker(...args)
  } catch (error) {
    console.warn('[terminal] could not bind a worker-created terminal', args[2], error)
  }
}
