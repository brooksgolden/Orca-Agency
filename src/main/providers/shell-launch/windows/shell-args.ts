import { win32 as pathWin32 } from 'node:path'
import { isWindowsGitBashShellPath } from '../../../pty/shell-startup/git-bash'
import { parseWslPath } from '../../../wsl/filesystem/unc-path-access'
import { toWindowsWslPath } from '../../../../shared/file-access/wsl-paths'
import { buildWslPaneCdCommand } from './wsl-pane-cd-command'
import { msysDrivePathToWindows } from '../../../../shared/file-access/cross-platform-path'
import {
  buildWslExecArgs,
  buildWslInteractiveLoginShellCommand
} from '../../../../shared/shell/wsl/wsl-login-shell-command'
import { quotePosixShell } from '../../../../shared/shell/launch/shell-argument-quoting'
import { getBashWrapperLaunchArgs } from '../../local-pty/local-pty-shell-ready'
import { ensureShellReadyWrappersAt } from '../../local-pty/local-pty-shell-ready-wrapper-generation'
import { encodePowerShellCommand } from '../../../../shared/shell/launch/powershell-command-encoding'
import {
  getPowerShellOsc133Bootstrap,
  getPowerShellOsc133StartupCommandMark
} from '../../../pty/shell-startup/powershell-osc133-bootstrap'
import { quoteStartupArg } from '../../../../shared/agent-launch/startup/tui-agent-startup-shell'
import { WSL_GUEST_ROOT_MARKER_COMMAND } from '../../../../shared/shell/wsl/wsl-guest-root-marker'

/** cmd.exe's own documented ceiling; callers that go through sshd budget below it. */
export const CMD_EXE_COMMAND_LINE_MAX_CHARS = 8191
const STARTUP_COMMAND_TEXT_MAX_CHARS = 6000
// CreateProcessW caps the whole command line (shell path, flags, payload, NUL) at 32,767 chars.
// Why: the OSC 133 bootstrap alone encodes to ~29.4k chars, so the old 28,400 cap sent every
// PowerShell startup command to unsynchronized typed delivery, which can garble agent arguments.
const CREATE_PROCESS_COMMAND_LINE_MAX_CHARS = 32_767
const POWERSHELL_COMMAND_LINE_MARGIN_CHARS = 256
const WINDOWS_MAX_PATH_CHARS = 260
const CMD_UTF8_SETUP_COMMAND = 'chcp 65001 > nul'
export const ORCA_CODEX_LAUNCH_PREFLIGHT_CMD_QUOTE_ENV = 'ORCA_CODEX_LAUNCH_PREFLIGHT_CMD_QUOTE'
const CMD_CODEX_LAUNCH_PREFLIGHT = `if defined ORCA_CODEX_LAUNCH_PREFLIGHT call %${ORCA_CODEX_LAUNCH_PREFLIGHT_CMD_QUOTE_ENV}%%ORCA_CODEX_LAUNCH_PREFLIGHT%%${ORCA_CODEX_LAUNCH_PREFLIGHT_CMD_QUOTE_ENV}% agent hooks prepare-codex > nul 2>&1`
// Git Bash inherits OEM codepage; select UTF-8 before TUIs write bytes, but keep startup working if chcp.com is missing.
const GIT_BASH_UTF8_LOGIN_COMMAND = 'chcp.com 65001 >/dev/null 2>&1; exec "$BASH" --login -i'

// Every Bash pane needs account-following wrappers; the rcfile also owns login startup.
function getGitBashLaunchCommand(): string {
  ensureShellReadyWrappersAt()
  const wrapperArgs = getBashWrapperLaunchArgs()
  if (!wrapperArgs) {
    return GIT_BASH_UTF8_LOGIN_COMMAND
  }
  const bashArgs = [...wrapperArgs, '-i']
    .map((arg) => (arg.startsWith('-') ? arg : quotePosixShell(arg.replace(/\\/g, '/'))))
    .join(' ')
  return `chcp.com 65001 >/dev/null 2>&1; exec "$BASH" ${bashArgs}`
}

/** Shared local/daemon resolution prevents shell-preference drift between execution paths. */
export type WindowsShellLaunchArgs = {
  shellArgs: string[]
  /** Startup is already in argv; suppress a second stdin write. */
  startupCommandDeliveredInShellArgs?: boolean
  /** Native node-pty cwd; WSL launches from Windows home and performs guest cd through argv. */
  effectiveCwd: string
  /** Requested path to validate even when WSL launches from a different native cwd. */
  validationCwd: string
}

export type WindowsShellWslContext = {
  distro: string
  treatPosixCwdAsWsl?: boolean
}

function getCmdShellArgStartupCommand(command?: string): string | null {
  if (!command || command.length > STARTUP_COMMAND_TEXT_MAX_CHARS) {
    return null
  }
  // C-runtime escaping mutates cmd /K quotes and trailing backslashes, and cmd /K stops at CR/LF;
  // interactive stdin preserves all three.
  if (command.includes('"') || /[\r\n]/.test(command) || command.endsWith('\\')) {
    return null
  }
  const commandArg = `${CMD_UTF8_SETUP_COMMAND} & ${command}`
  if (commandArg.length > CMD_EXE_COMMAND_LINE_MAX_CHARS) {
    return null
  }
  return command
}

function getPowerShellRestoreCwdCommand(cwd: string): string {
  // Profiles may change directory; restore requested PTY cwd afterward.
  return [
    '',
    `try { Set-Location -LiteralPath ${quoteStartupArg(cwd, 'powershell')} -ErrorAction Stop } catch { Write-Warning "Failed to restore working directory: $_" }`
  ].join('\n')
}

const POWERSHELL_RESTORE_PROCESS_CWD_COMMAND = [
  '',
  'try { Set-Location -LiteralPath ([System.Environment]::CurrentDirectory) -ErrorAction Stop } catch { Write-Warning "Failed to restore working directory: $_" }'
].join('\n')

function powerShellEncodedCommandBudget(shellPath: string): number {
  const fixedArgs = ' -NoLogo -NoExit -EncodedCommand '
  // Why: a bare or relative shell path can grow when the PTY host resolves it, so budget at least
  // a full MAX_PATH executable. +2 for the quotes ConPTY may add around a path with spaces.
  const resolvedShellPathChars = Math.max(shellPath.length, WINDOWS_MAX_PATH_CHARS)
  return (
    CREATE_PROCESS_COMMAND_LINE_MAX_CHARS -
    (resolvedShellPathChars + 2) -
    fixedArgs.length -
    POWERSHELL_COMMAND_LINE_MARGIN_CHARS
  )
}

function getPowerShellEncodedCommand(
  shellPath: string,
  cwd: string,
  startupCommand?: string
): {
  encodedCommand: string
  startupCommandDeliveredInShellArgs?: boolean
} {
  const budget = powerShellEncodedCommandBudget(shellPath)
  const bootstrap = `${getPowerShellOsc133Bootstrap()}${getPowerShellRestoreCwdCommand(cwd)}`
  const bootstrapOnly = (): { encodedCommand: string } => {
    const encodedBootstrap = encodePowerShellCommand(bootstrap)
    if (encodedBootstrap.length <= budget) {
      return { encodedCommand: encodedBootstrap }
    }
    // Why: a very long cwd can push the bootstrap past CreateProcess. The PTY already spawns in
    // that cwd, and Set-Location in a profile does not move the process directory, so restore
    // from it instead of embedding the path; a profile can still not strand the agent elsewhere.
    return {
      encodedCommand: encodePowerShellCommand(
        `${getPowerShellOsc133Bootstrap()}${POWERSHELL_RESTORE_PROCESS_CWD_COMMAND}`
      )
    }
  }
  if (!startupCommand || startupCommand.length > STARTUP_COMMAND_TEXT_MAX_CHARS) {
    return bootstrapOnly()
  }

  const command = `${bootstrap}\n${getPowerShellOsc133StartupCommandMark()}\n${startupCommand}`
  const encodedCommand = encodePowerShellCommand(command)
  // UTF-16/base64 expands payloads; leave margin under CreateProcess 32,767-character limit.
  if (encodedCommand.length > budget) {
    return bootstrapOnly()
  }

  return {
    encodedCommand,
    startupCommandDeliveredInShellArgs: true
  }
}

function buildWslShellArgs(cwd: string | null, distro?: string): string[] {
  ensureShellReadyWrappersAt()
  const setupCommand = [
    buildWslPaneCdCommand(cwd),
    'export PATH="$HOME/.local/bin:$PATH"',
    // Before any user startup file: the PTY owner binds this guest root to its live terminal.
    WSL_GUEST_ROOT_MARKER_COMMAND,
    buildWslInteractiveLoginShellCommand()
  ].join(' && ')
  // Match the distro login shell used by environment detection, including customized zsh.
  return buildWslExecArgs(distro, ['sh', '-c', setupCommand])
}

/** Apply UTF-8/bootstrap profiles, preserve guest cwd, and share argv semantics across local and daemon spawns. */
export function resolveWindowsShellLaunchArgs(
  shellPath: string,
  cwd: string,
  defaultCwd: string,
  wslContext?: WindowsShellWslContext,
  startupCommand?: string,
  codexLaunchPreflightCommand?: string
): WindowsShellLaunchArgs {
  const shellBasename = pathWin32.basename(shellPath).toLowerCase()
  const nativeCwd = msysDrivePathToWindows(cwd)

  if (shellBasename === 'cmd.exe') {
    const shellArgStartupCommand = getCmdShellArgStartupCommand(startupCommand)
    const startupCommands = [
      CMD_UTF8_SETUP_COMMAND,
      ...(codexLaunchPreflightCommand ? [CMD_CODEX_LAUNCH_PREFLIGHT] : []),
      ...(shellArgStartupCommand ? [shellArgStartupCommand] : [])
    ]
    return {
      shellArgs: ['/K', startupCommands.join(' & ')],
      ...(shellArgStartupCommand ? { startupCommandDeliveredInShellArgs: true } : {}),
      effectiveCwd: nativeCwd,
      validationCwd: nativeCwd
    }
  }

  if (shellBasename === 'powershell.exe' || shellBasename === 'pwsh.exe') {
    const powerShellCommand = getPowerShellEncodedCommand(shellPath, nativeCwd, startupCommand)
    // Windows status requires OSC 133 prompt/readline hooks after profiles; encoded delivery follows powershell-osc133-bootstrap.ts MDE review.
    return {
      shellArgs: ['-NoLogo', '-NoExit', '-EncodedCommand', powerShellCommand.encodedCommand],
      ...(powerShellCommand.startupCommandDeliveredInShellArgs
        ? { startupCommandDeliveredInShellArgs: true }
        : {}),
      effectiveCwd: nativeCwd,
      validationCwd: nativeCwd
    }
  }

  if (isWindowsGitBashShellPath(shellPath)) {
    return {
      shellArgs: ['-c', getGitBashLaunchCommand()],
      effectiveCwd: nativeCwd,
      validationCwd: nativeCwd
    }
  }

  if (shellBasename === 'wsl.exe') {
    const wslInfo = parseWslPath(cwd)
    if (wslInfo) {
      return {
        shellArgs: buildWslShellArgs(wslInfo.linuxPath, wslInfo.distro),
        effectiveCwd: defaultCwd,
        validationCwd: cwd
      }
    }
    if (wslContext?.treatPosixCwdAsWsl && cwd.startsWith('/')) {
      return {
        shellArgs: buildWslShellArgs(cwd, wslContext.distro),
        effectiveCwd: defaultCwd,
        validationCwd: toWindowsWslPath(cwd, wslContext.distro)
      }
    }
    const driveMatch = nativeCwd.replace(/\\/g, '/').match(/^([A-Za-z]):\/?(.*)$/)
    return {
      shellArgs: buildWslShellArgs(
        driveMatch ? `${driveMatch[1]}:\\${driveMatch[2]}` : null,
        wslContext?.distro
      ),
      effectiveCwd: defaultCwd,
      validationCwd: nativeCwd
    }
  }

  return {
    shellArgs: [],
    effectiveCwd: nativeCwd,
    validationCwd: nativeCwd
  }
}
