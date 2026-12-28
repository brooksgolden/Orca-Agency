import { spawn, type ChildProcess } from 'node:child_process'
import { windowsSystem32Binary } from '@orca/process-host/windows-system-binary'
import { childProcessHasExited } from '@orca/process-host/process-tree-termination'
import { createPosixGroupTermination } from '@orca/process-host/posix-group-termination'
import { createOutputSink } from '@orca/process-host/bounded-output-sink'
import type { ClientChannel } from 'ssh2'
import type { AutomationPrecheck } from '../../../shared/automations/automation-definition'
import type { AutomationPrecheckResult } from '../../../shared/automations/history/automation-run'
import { getSshConnectionManager } from '../../ssh/targets/ssh-target-registry'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { admitSelfInitiatedTreeKill } from '../../pty/process-retirement/own-chromium-tree-kill-guard'
import { ScheduledLocalAutomationDeferredError } from '../local-schedule-gate'
import { errorMessage } from '../../../shared/errors/error-message'
import { resolveHookCommand } from '../../workspace-hooks/windows-hook-command'
import { decodeWindowsShellOutput } from '../../windows/windows-shell-output-decoding'
import {
  createPrecheckResult,
  decodeByteTail,
  failedPrecheckResult,
  MAX_PRECHECK_OUTPUT_BYTES
} from './precheck-result'
export { failedPrecheckResult }

type AutomationPrecheckExecutionTarget =
  | {
      type: 'local'
      cwd: string
    }
  | {
      type: 'ssh'
      cwd: string
      connectionId: string
    }

export function killWindowsPrecheckProcessTree(child: ChildProcess): void {
  const pid = child.pid
  // An exited root's pid may be reused before close; only the handle kill is safe then.
  if (
    !pid ||
    childProcessHasExited(child) ||
    !admitSelfInitiatedTreeKill({
      pid,
      site: 'automation-precheck-timeout',
      scope: 'win-taskkill-tree'
    })
  ) {
    child.kill()
    return
  }
  try {
    // Shell prechecks can leave descendants running after the root exits.
    const killer = spawn(windowsSystem32Binary('taskkill.exe'), ['/pid', String(pid), '/t', '/f'], {
      stdio: 'ignore',
      windowsHide: true
    })
    killer.on('error', () => child.kill())
    killer.unref()
  } catch {
    child.kill()
  }
}

async function runLocalPrecheck(
  precheck: AutomationPrecheck,
  target: Extract<AutomationPrecheckExecutionTarget, { type: 'local' }>,
  shouldContinue?: () => boolean
): Promise<AutomationPrecheckResult> {
  if (shouldContinue?.() === false) {
    throw new ScheduledLocalAutomationDeferredError()
  }
  const startedAt = Date.now()
  try {
    const runner = await resolveHookCommand(precheck.command, { failFast: false })
    try {
      if (shouldContinue?.() === false) {
        throw new ScheduledLocalAutomationDeferredError()
      }
      return await spawnLocalPrecheck(precheck, target, runner.command, startedAt, shouldContinue)
    } finally {
      await runner.cleanup?.()
    }
  } catch (error) {
    if (error instanceof ScheduledLocalAutomationDeferredError) {
      throw error
    }
    return failedPrecheckResult(precheck, startedAt, errorMessage(error))
  }
}

function spawnLocalPrecheck(
  precheck: AutomationPrecheck,
  target: Extract<AutomationPrecheckExecutionTarget, { type: 'local' }>,
  command: string,
  startedAt: number,
  shouldContinue?: () => boolean
): Promise<AutomationPrecheckResult> {
  const timeoutMs = precheck.timeoutSeconds * 1000
  return new Promise((resolve, reject) => {
    const stdout = createOutputSink(MAX_PRECHECK_OUTPUT_BYTES, 'tail')
    const stderr = createOutputSink(MAX_PRECHECK_OUTPUT_BYTES, 'tail')
    let timedOut = false
    let deferred = false
    let activityCheck: ReturnType<typeof setInterval> | null = null
    let settled = false
    let timeout: ReturnType<typeof setTimeout> | null = null

    const child = spawn(command, {
      cwd: target.cwd,
      detached: process.platform !== 'win32',
      env: process.env,
      shell: true,
      windowsHide: true
    })

    const settle = (exitCode: number | null, error: string | null): void => {
      if (settled) {
        return
      }
      settled = true
      if (activityCheck) {
        clearInterval(activityCheck)
      }
      if (timeout) {
        clearTimeout(timeout)
        timeout = null
      }
      if (deferred) {
        reject(new ScheduledLocalAutomationDeferredError())
        return
      }
      resolve(
        createPrecheckResult({
          precheck,
          startedAt,
          stdout: decodeByteTail(stdout, decodeWindowsShellOutput),
          stderr: decodeByteTail(stderr, decodeWindowsShellOutput),
          exitCode,
          timedOut,
          error
        })
      )
    }

    const timeoutError = `Precheck timed out after ${precheck.timeoutSeconds}s.`
    // Why: close can come before SIGKILL reaches a member that ignored SIGTERM, or never while a
    // descendant the kill cannot reach holds the pipes, so a timed-out precheck settles on its kill.
    const settleTimedOut = (): void => {
      child.stdout?.destroy()
      child.stderr?.destroy()
      settle(null, timeoutError)
    }
    const posixGroup =
      process.platform === 'win32' ? null : createPosixGroupTermination(child, () => undefined)

    timeout = setTimeout(() => {
      if (deferred) {
        return
      }
      timedOut = true
      if (posixGroup) {
        void posixGroup.stop().then(settleTimedOut)
        return
      }
      killWindowsPrecheckProcessTree(child)
      settleTimedOut()
    }, timeoutMs)

    if (shouldContinue) {
      activityCheck = setInterval(() => {
        if (settled || deferred || timedOut || shouldContinue() !== false) {
          return
        }
        deferred = true
        if (activityCheck) {
          clearInterval(activityCheck)
        }
        if (posixGroup) {
          void posixGroup.stop().then(settleTimedOut)
          return
        }
        killWindowsPrecheckProcessTree(child)
        settleTimedOut()
      }, 1000)
      activityCheck.unref?.()
    }
    child.stdout?.on('data', stdout.write)
    child.stderr?.on('data', stderr.write)
    child.on('error', (error) => {
      settle(null, error.message)
    })
    child.on('close', (code) => {
      if (!timedOut && !deferred) {
        settle(typeof code === 'number' ? code : null, null)
      } else if (posixGroup) {
        posixGroup.close()
      }
    })
  })
}

const decodeUtf8 = (bytes: Buffer): string => bytes.toString('utf8')

function runSshChannelPrecheck(args: {
  precheck: AutomationPrecheck
  channel: ClientChannel
  startedAt: number
}): Promise<AutomationPrecheckResult> {
  const { precheck, channel, startedAt } = args
  const timeoutMs = precheck.timeoutSeconds * 1000
  return new Promise((resolve) => {
    const stdout = createOutputSink(MAX_PRECHECK_OUTPUT_BYTES, 'tail')
    const stderr = createOutputSink(MAX_PRECHECK_OUTPUT_BYTES, 'tail')
    let exitCode: number | null = null
    let timedOut = false
    let settled = false
    let timeout: ReturnType<typeof setTimeout> | null = null

    const settle = (exitCode: number | null, error: string | null): void => {
      if (settled) {
        return
      }
      settled = true
      if (timeout) {
        clearTimeout(timeout)
        timeout = null
      }
      resolve(
        createPrecheckResult({
          precheck,
          startedAt,
          stdout: decodeByteTail(stdout, decodeUtf8),
          stderr: decodeByteTail(stderr, decodeUtf8),
          exitCode,
          timedOut,
          error
        })
      )
    }

    timeout = setTimeout(() => {
      timedOut = true
      channel.close()
    }, timeoutMs)

    const fail = (error: Error): void => {
      settle(null, error.message)
    }
    channel.on('error', fail)
    channel.stderr.on('error', fail)
    channel.on('data', stdout.write)
    channel.stderr.on('data', stderr.write)
    channel.on('exit', (code: number | null) => {
      exitCode = typeof code === 'number' ? code : null
    })
    channel.on('close', (code?: number | null) => {
      if (typeof code === 'number') {
        exitCode = code
      }
      settle(exitCode, timedOut ? `Precheck timed out after ${precheck.timeoutSeconds}s.` : null)
    })
  })
}

async function runSshPrecheck(
  precheck: AutomationPrecheck,
  target: Extract<AutomationPrecheckExecutionTarget, { type: 'ssh' }>
): Promise<AutomationPrecheckResult> {
  const startedAt = Date.now()
  const manager = getSshConnectionManager()
  const connection = manager?.getConnection(target.connectionId)
  if (!connection || connection.getState().status !== 'connected') {
    return failedPrecheckResult(precheck, startedAt, 'SSH target is not connected.')
  }
  try {
    // Why: `cd && cmd` would still run `||`, `;` and later lines in $HOME when cd fails.
    const remoteCommand = `cd ${quotePosixShell(target.cwd)} || exit\n${precheck.command}`
    const channel = await connection.execWithClosedStdin(remoteCommand)
    return await runSshChannelPrecheck({ precheck, channel, startedAt })
  } catch (error) {
    return failedPrecheckResult(precheck, startedAt, errorMessage(error))
  }
}

export async function runAutomationPrecheck(args: {
  precheck: AutomationPrecheck
  target: AutomationPrecheckExecutionTarget
  shouldContinue?: () => boolean
}): Promise<AutomationPrecheckResult> {
  if (args.target.type === 'ssh') {
    return await runSshPrecheck(args.precheck, args.target)
  }
  return await runLocalPrecheck(args.precheck, args.target, args.shouldContinue)
}
