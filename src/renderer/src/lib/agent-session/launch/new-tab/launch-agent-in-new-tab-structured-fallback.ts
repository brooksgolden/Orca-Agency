import { launchStructuredAgentFromNewTab } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab-structured-route'
import type { LaunchAgentInNewTabArgs } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab-args'
import type { AgentTabLaunchOutcome } from './launch-agent-in-new-tab-host-agents'

/** Opens a structured native-chat launch; when the host declines, the same launch opens as a terminal. */
export function launchStructuredNewTabWithTerminalFallback(
  args: LaunchAgentInNewTabArgs,
  notifyFailure: boolean,
  plan: Parameters<typeof launchStructuredAgentFromNewTab>[0]['plan'],
  launchAgain: (next: LaunchAgentInNewTabArgs, notifyFailure: boolean) => AgentTabLaunchOutcome
): AgentTabLaunchOutcome {
  const { worktreeId, groupId, activate, beforeSurfaceOpen } = args
  const structured = launchStructuredAgentFromNewTab({
    plan,
    worktreeId,
    ...(activate === false ? { activate: false } : {}),
    ...(args.focusIntent ? { focusIntent: args.focusIntent } : {}),
    ...(groupId ? { groupId } : {}),
    ...(beforeSurfaceOpen ? { beforeSurfaceOpen } : {}),
    ...(args.onStructuredHostDeclined ? { onHostDeclined: args.onStructuredHostDeclined } : {}),
    // The host's "no" opens this same launch as a terminal, with the caller's arguments.
    openTerminal: (terminalPlan, terminalActivate) =>
      launchAgain(
        {
          ...args,
          beforeSurfaceOpen: undefined,
          // A terminal opened behind the visible chat leaves its refusal to that chat's notice.
          ...(terminalActivate === false
            ? { prompt: undefined, activate: false, presentsRefusal: true as const }
            : {}),
          requestId: undefined,
          agentSessionLaunchPlan: terminalPlan
        },
        notifyFailure
      )
  })
  if (!structured) {
    args.focusIntent?.cancel()
    return null
  }
  return structured
}
