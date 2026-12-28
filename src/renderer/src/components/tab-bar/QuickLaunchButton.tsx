import { useCallback, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { appStoreActions } from '@/store/actions'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { getAgentCatalog } from '@/lib/agent-catalog/agent-catalog'
import { useOptionalShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import { useAgentDetectionTargetForWorktree } from '@/lib/agent-session/launch/inventory/useAgentDetectionTarget'
import { useDetectedAgents } from '@/lib/agent-session/launch/inventory/useDetectedAgents'
import { launchAgentInNewTabWithOutcome } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab'
import { captureNativeChatComposerFocusIntent } from '@/components/native-chat/composer/focus/native-chat-composer-focus-intent'
import { newAgentPromptOutcome } from '@/lib/agent-session/launch/prompt/new-agent-prompt-outcome'
import { getStructuredAgentLaunchStatus } from '@/lib/agent-session/launch/structured-agent-session-launch-status'
import { subscribeStructuredAgentLaunchStatus } from '@/lib/agent-session/launch/structured-agent-session-launch-state-store'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { isAgentSessionHandleProvider } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import type { LaunchSource } from '../../../../shared/telemetry/schemas/telemetry-property-schemas'
import type { TopLevelView } from '../../../../shared/ui-chrome/ui-chrome-types'
import { DEFAULT_DISABLED_TUI_AGENTS } from '../../../../shared/agent-launch/catalog/tui-agent-selection'
import { listedAgentIds } from '../../../../shared/agent-launch/picker/agent-launch-picker-listing'

function getCatalogEntry(agent: TuiAgent) {
  return getAgentCatalog().find((entry) => entry.id === agent)
}

function orderAgents(
  defaultAgent: TuiAgent | 'blank' | null | undefined,
  detected: TuiAgent[]
): TuiAgent[] {
  const inCatalogOrder = getAgentCatalog()
    .filter((entry) => detected.includes(entry.id))
    .map((entry) => entry.id)
  if (!defaultAgent || defaultAgent === 'blank' || !inCatalogOrder.includes(defaultAgent)) {
    return inCatalogOrder
  }
  // Why: surface the user's configured default first, matching the split-button behavior.
  return [defaultAgent, ...inCatalogOrder.filter((id) => id !== defaultAgent)]
}

/** The toast only fires on a surface where the user can see the failed launch. */
export function shouldShowLaunchWatchdogTimeout({
  hasPty,
  isWorktreeActive,
  activeView
}: {
  hasPty: boolean
  isWorktreeActive: boolean
  activeView: TopLevelView
}): boolean {
  if (hasPty) {
    return false
  }
  // Why the sessions view too: the grid launches into workspaces that are not
  // the active one, so its card would fail silently while the user watches it.
  return isWorktreeActive || activeView === 'sessions'
}

function getLaunchWatchdogTimeoutMessage(label: string): string {
  return `Couldn't launch ${label}: the terminal did not start.`
}

type QuickLaunchAgentMenuItemsProps = {
  worktreeId: string
  executionHostId?: ExecutionHostId
  groupId?: string
  onLaunched?: (tabId: string) => void
  onFocusTerminal?: (tabId: string) => void
  onStructuredLaunched?: (sessionId: string) => void
  onHostPublished?: () => void
  prompt?: string
  promptDelivery?: 'auto-submit' | 'draft' | 'submit-after-ready'
  launchSource?: LaunchSource
  onPromptDelivered?: () => void
  onPromptHandedOff?: (delivered: Promise<unknown>) => void
  disabled?: boolean
  activate?: boolean
}

function launchFromMenu(ctx: QuickLaunchAgentMenuItemsProps, { agent }: { agent: TuiAgent }): void {
  const label = getCatalogEntry(agent)?.label ?? agent
  const result = launchAgentInNewTabWithOutcome({
    requestId: createNonSecureContextUuid(),
    focusIntent: captureNativeChatComposerFocusIntent(),
    agent,
    worktreeId: ctx.worktreeId,
    groupId: ctx.groupId,
    workspaceExecutionHostId: ctx.executionHostId,
    activate: ctx.activate,
    prompt: ctx.prompt,
    promptDelivery: ctx.promptDelivery,
    launchSource: ctx.launchSource,
    onPromptDelivered: ctx.onPromptDelivered,
    ...(ctx.onPromptHandedOff ? { promptKeptByCaller: true as const } : {})
  })
  if (!result || 'refused' in result) {
    return
  }
  if (ctx.onPromptHandedOff && result.promptDeliveryResult) {
    ctx.onPromptHandedOff(newAgentPromptOutcome({ delivery: result.promptDeliveryResult }))
  }
  if (result.structuredSettlement && ctx.onStructuredLaunched) {
    void result.structuredSettlement.then((settlement) => {
      if (settlement.kind === 'structured' || settlement.kind === 'visibility-unknown') {
        ctx.onStructuredLaunched?.(settlement.sessionId)
      }
    })
  }
  if (result.surface.kind === 'host-published') {
    ctx.onHostPublished?.()
    return
  }
  if (result.surface.kind === 'local-chat') {
    return
  }
  const tabId = result.surface.tabId
  ctx.onLaunched?.(tabId)
  ctx.onFocusTerminal?.(tabId)
  // Use the launch's authoritative completion instead of polling every tab while the PTY starts.
  if (result.terminalCompletion) {
    void result.terminalCompletion.then(({ outcome }) => {
      if (outcome.status !== 'failed') {
        return
      }
      const state = useAppStore.getState()
      if (
        shouldShowLaunchWatchdogTimeout({
          hasPty: (state.ptyIdsByTabId[tabId]?.length ?? 0) > 0,
          isWorktreeActive: state.activeWorktreeId === ctx.worktreeId,
          activeView: state.activeView
        })
      ) {
        toast.message(getLaunchWatchdogTimeoutMessage(label))
      }
    })
  }
}

/** Structured-chat launches still starting, per agent; the row waits on them. */
function useStructuredLaunchPendingAgents(
  worktreeId: string | undefined
): (agent: TuiAgent) => boolean {
  // One hook per structured provider: the launch registry is keyed by agent, and hooks cannot run
  // inside the agent list's render loop.
  const claudeStatus = useSyncExternalStore(
    subscribeStructuredAgentLaunchStatus,
    () => (worktreeId ? getStructuredAgentLaunchStatus(worktreeId, 'claude') : 'idle'),
    () => 'idle'
  )
  const codexStatus = useSyncExternalStore(
    subscribeStructuredAgentLaunchStatus,
    () => (worktreeId ? getStructuredAgentLaunchStatus(worktreeId, 'codex') : 'idle'),
    () => 'idle'
  )
  return (agent) => {
    const status = agent === 'claude' ? claudeStatus : agent === 'codex' ? codexStatus : 'idle'
    return isAgentSessionHandleProvider(agent) && status === 'pending'
  }
}

/** What a launch surface needs to list and start agents, with none of the menu markup. */
export type QuickLaunchAgentsController = {
  /** Enabled detected agents in catalog order, the user's default first. */
  agents: TuiAgent[]
  /** Null while detection has not answered; empty when the host reports none. */
  detectedIds: TuiAgent[] | null
  defaultAgent: TuiAgent | 'blank' | null | undefined
  /** The new-agent shortcut label, shown against the default agent only. */
  newAgentShortcut: string | null
  labelFor: (agent: TuiAgent) => string
  /** A structured native-chat launch for this agent is still starting; the row waits on it. */
  isLaunchPending: (agent: TuiAgent) => boolean
  runLaunch: (agent: TuiAgent) => void
  openAgentSettings: () => void
}

/**
 * The launch logic behind `QuickLaunchAgentMenuItems`, for a surface that renders its own
 * rows (the session grid's Command picker). Detection, ordering, the launch call and its
 * watchdog live here once, so the two surfaces cannot drift apart.
 */
export function useQuickLaunchAgents({
  worktreeId,
  executionHostId,
  groupId,
  onLaunched,
  onFocusTerminal,
  onStructuredLaunched,
  onHostPublished,
  prompt,
  promptDelivery,
  launchSource,
  onPromptDelivered,
  onPromptHandedOff,
  disabled = false,
  activate
}: QuickLaunchAgentMenuItemsProps): QuickLaunchAgentsController {
  // Why: resolving only the SSH connectionId here made paired-runtime
  // worktrees fall back to LOCAL detection, listing the client's agents
  // instead of the remote server's. Use the same ssh/runtime/local owner
  // resolution as the rest of the tab bar.
  const agentDetectionTarget = useAgentDetectionTargetForWorktree(worktreeId, executionHostId)
  const { detectedIds } = useDetectedAgents(agentDetectionTarget)
  const defaultAgent = useAppStoreKey('settings', (settings) => settings?.defaultTuiAgent)
  const disabledAgents = useAppStoreKey(
    'settings',
    (settings) => settings?.disabledTuiAgents ?? DEFAULT_DISABLED_TUI_AGENTS
  )
  const openSettingsPage = appStoreActions.openSettingsPage
  const openSettingsTarget = appStoreActions.openSettingsTarget
  const newAgentShortcut = useOptionalShortcutLabel('tab.newAgent')
  const isLaunchPending = useStructuredLaunchPendingAgents(worktreeId)

  const openAgentSettings = useCallback(() => {
    openSettingsTarget({ pane: 'agents', repoId: null })
    openSettingsPage()
  }, [openSettingsPage, openSettingsTarget])

  const runLaunch = useCallback(
    (agent: TuiAgent) => {
      if (disabled) {
        return
      }
      launchFromMenu(
        {
          worktreeId,
          executionHostId,
          groupId,
          prompt,
          promptDelivery,
          launchSource,
          activate,
          onPromptDelivered,
          onPromptHandedOff,
          onLaunched,
          onFocusTerminal,
          onHostPublished,
          onStructuredLaunched
        },
        { agent }
      )
    },
    [
      worktreeId,
      executionHostId,
      groupId,
      onLaunched,
      onFocusTerminal,
      onStructuredLaunched,
      onHostPublished,
      prompt,
      promptDelivery,
      launchSource,
      activate,
      onPromptDelivered,
      onPromptHandedOff,
      disabled
    ]
  )

  const enabledDetectedIds = detectedIds
    ? listedAgentIds({
        detected: detectedIds,
        disabled: disabledAgents,
        order: getAgentCatalog().map((entry) => entry.id)
      })
    : []
  const agents = detectedIds ? orderAgents(defaultAgent, enabledDetectedIds) : []
  const labelFor = useCallback((agent: TuiAgent) => getCatalogEntry(agent)?.label ?? agent, [])

  return {
    agents,
    detectedIds,
    defaultAgent,
    newAgentShortcut,
    labelFor,
    isLaunchPending,
    runLaunch,
    openAgentSettings
  }
}
