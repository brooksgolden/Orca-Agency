import { findGitSubcommandIndex } from '../../../shared/git/commands/git-command-classification'

export function isWindowsGitReadWorkerCommand(args: readonly string[]): boolean {
  if (process.platform !== 'win32') {
    return false
  }
  const subcommand = findGitSubcommandIndex(args)
  if (args[subcommand] === 'status') {
    // The desktop main loop consumes these refreshes and owns the packaged worker.
    return process.type === 'browser'
  }
  return args[subcommand] === 'worktree' && args[subcommand + 1] === 'list'
}
