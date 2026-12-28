import type { Automation } from '../../../shared/automations/automation-definition'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { AutomationRunTargetResult } from '../ownership/run-target-resolution'

export type RunTarget = Extract<AutomationRunTargetResult, { ok: true }>

export function definition(automation: Automation) {
  const { lastRunAt: _last, updatedAt: _updated, nextRunAt: _next, ...configured } = automation
  return configured
}

export function destination(target: RunTarget) {
  if ('bot' in target) {
    return { cwd: target.cwd, botId: target.bot.id, workspaceId: target.workspaceId }
  }
  return {
    cwd: target.cwd,
    repoId: target.repo.id,
    repoPath: target.repo.path,
    host: getRepoExecutionHostId(target.repo),
    setupId: target.setup?.id
  }
}
