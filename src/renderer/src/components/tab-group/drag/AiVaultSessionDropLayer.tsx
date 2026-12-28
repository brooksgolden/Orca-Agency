import { acquireWebviewsDragPassthrough } from '../../browser-pane/host-guest/drag/webview-drag-passthrough'
import { getAiVaultResumeWorkspaceWslDistro } from '@/lib/agent-session/resume/history/ai-vault-resume-shell'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { toast } from 'sonner'
import { canResumeAiVaultSessionOnTarget } from '../../../../../shared/ai-vault/resume/ai-vault-resume-target'
import {
  getAiVaultResumeWorkspaceExecutionHostId,
  getAiVaultResumeWorkspaceTargetStatus
} from '@/lib/agent-session/resume/history/ai-vault-resume-target'
import {
  AI_VAULT_SESSION_DRAG_END_EVENT,
  AI_VAULT_SESSION_DRAG_START_EVENT,
  clearAiVaultSessionDragData,
  hasAiVaultSessionDragData,
  readAiVaultSessionDragData,
  readAiVaultSessionDropHandler
} from '@/lib/agent-session/resume/history/ai-vault-session-drag'
import { buildAiVaultDropRepinStartup } from '@/lib/agent-session/resume/history/ai-vault-resume-command'
import { getAiVaultAgentProviderSession } from '../../../../../shared/ai-vault/resume/ai-vault-resume-startup'
import { launchAiVaultSessionInNewTab } from '@/lib/agent-session/resume/history/launch-ai-vault-session'
import { prepareAiVaultTerminalResumeRequest } from '@/lib/agent-session/resume/history/ai-vault-session-resume-preparation'
import { describeAiVaultResumeFailure } from '@/lib/agent-session/resume/history/ai-vault-resume-refusal'
import { useAppStore } from '@/store/index'
import { resolveDropZone } from './tab-drop-zone'
import { translate } from '@/i18n/i18n'
import { activateAiVaultStructuredSession } from '@/lib/agent-session/open/activate-ai-vault-structured-session'
import type { TabDropZone } from './tab-drag-data'

type PaneDropTarget = {
  groupId: string
  zone: TabDropZone
  overlayStyle: CSSProperties
}
type DropPoint = { x: number; y: number }

function getZoneOverlayStyle(rect: DOMRect, layerRect: DOMRect, zone: TabDropZone): CSSProperties {
  const left = rect.left - layerRect.left
  const top = rect.top - layerRect.top
  const width = rect.width
  const height = rect.height

  switch (zone) {
    case 'up':
      return { left, top, width, height: height / 2 }
    case 'down':
      return { left, top: top + height / 2, width, height: height / 2 }
    case 'left':
      return { left, top, width: width / 2, height }
    case 'right':
      return { left: left + width / 2, top, width: width / 2, height }
    case 'center':
      return { left, top, width, height }
  }
}

function containsPoint(rect: DOMRect, x: number, y: number): boolean {
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
}

function resolvePaneDropTarget(
  worktreeId: string,
  layerRect: DOMRect,
  point: DropPoint
): PaneDropTarget | null {
  const elements = Array.from(
    document.querySelectorAll<HTMLElement>('[data-tab-group-body-id][data-worktree-id]')
  )
  for (const element of elements) {
    if (element.dataset.worktreeId !== worktreeId) {
      continue
    }
    const groupId = element.dataset.tabGroupBodyId
    const rect = element.getBoundingClientRect()
    if (!groupId || rect.width <= 0 || rect.height <= 0 || !containsPoint(rect, point.x, point.y)) {
      continue
    }
    const zone = resolveDropZone(rect, point)
    return {
      groupId,
      zone,
      overlayStyle: getZoneOverlayStyle(rect, layerRect, zone)
    }
  }
  return null
}

export default function AiVaultSessionDropLayer({
  worktreeId,
  enabled
}: {
  worktreeId: string
  enabled: boolean
}): React.JSX.Element {
  const [isDragActive, setIsDragActive] = useState(false)
  const [target, setTarget] = useState<PaneDropTarget | null>(null)
  const layerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (enabled && isDragActive) {
      return acquireWebviewsDragPassthrough()
    }
    return undefined
  }, [enabled, isDragActive])

  const clearDragState = useCallback(() => {
    setIsDragActive(false)
    setTarget(null)
    clearAiVaultSessionDragData()
  }, [])

  useEffect(() => {
    if (!isDragActive) {
      return
    }
    // Native drags suppress pointer events; the first one afterward proves a missed end.
    const reset = () => {
      setIsDragActive(false)
      setTarget(null)
    }
    window.addEventListener('pointermove', reset, { capture: true, once: true })
    window.addEventListener('pointerdown', reset, { capture: true, once: true })
    window.addEventListener('blur', reset, { once: true })
    return () => {
      window.removeEventListener('pointermove', reset, true)
      window.removeEventListener('pointerdown', reset, true)
      window.removeEventListener('blur', reset)
    }
  }, [isDragActive])

  const updateTarget = useCallback(
    (dataTransfer: DataTransfer, point: DropPoint): PaneDropTarget | null => {
      if (!hasAiVaultSessionDragData(dataTransfer)) {
        setTarget(null)
        return null
      }
      const layerElement = layerRef.current
      if (!layerElement) {
        setTarget(null)
        return null
      }
      const layerRect = layerElement.getBoundingClientRect()
      const nextTarget = resolvePaneDropTarget(worktreeId, layerRect, {
        x: point.x,
        y: point.y
      })
      setTarget((current) => {
        if (
          current?.groupId === nextTarget?.groupId &&
          current?.zone === nextTarget?.zone &&
          current?.overlayStyle.left === nextTarget?.overlayStyle.left &&
          current?.overlayStyle.top === nextTarget?.overlayStyle.top &&
          current?.overlayStyle.width === nextTarget?.overlayStyle.width &&
          current?.overlayStyle.height === nextTarget?.overlayStyle.height
        ) {
          return current
        }
        return nextTarget
      })
      return nextTarget
    },
    [worktreeId]
  )

  const handleSessionDrop = useCallback(
    (dataTransfer: DataTransfer, point: DropPoint): boolean => {
      if (!hasAiVaultSessionDragData(dataTransfer)) {
        return false
      }

      const dropTarget = updateTarget(dataTransfer, point)
      // Overlapping owner surfaces must not consume another pane's shared drag payload.
      if (!dropTarget) {
        return false
      }
      const payload = readAiVaultSessionDragData(dataTransfer)
      const sidebarDrop = payload ? readAiVaultSessionDropHandler(payload) : undefined
      clearDragState()
      if (!payload) {
        toast.error(
          translate(
            'auto.components.tab.group.AiVaultSessionDropLayer.couldNotReadPayload',
            'Could not read the session drag payload.'
          )
        )
        return true
      }
      if (sidebarDrop) {
        sidebarDrop({
          worktreeId,
          groupId: dropTarget.groupId,
          splitDirection: dropTarget.zone === 'center' ? undefined : dropTarget.zone
        })
        return true
      }
      if (payload.sidebarChat) {
        toast.error('This chat drag expired. Drag the chat again from the sidebar.')
        return true
      }
      if (payload.structuredSession) {
        // Use Resume’s reveal path because activating a chat by ID alone cannot reopen its closed tab.
        void activateAiVaultStructuredSession({
          ...payload,
          executionHostId: payload.sessionExecutionHostId
        })
        return true
      }

      const state = useAppStore.getState()
      const targetStatus = getAiVaultResumeWorkspaceTargetStatus(state, worktreeId)
      const targetExecutionHostId = getAiVaultResumeWorkspaceExecutionHostId(state, worktreeId)
      if (targetStatus === 'unknown') {
        toast.error(
          translate(
            'auto.components.tab.group.AiVaultSessionDropLayer.openSupportedWorkspace',
            'Open a workspace before resuming a session.'
          )
        )
        return true
      }
      if (
        !canResumeAiVaultSessionOnTarget({
          sessionFilePath: payload.sessionFilePath ?? null,
          sessionExecutionHostId: payload.sessionExecutionHostId ?? null,
          targetStatus,
          targetExecutionHostId,
          targetWslDistro: getAiVaultResumeWorkspaceWslDistro(state, worktreeId)
        })
      ) {
        toast.error(
          translate(
            'auto.components.tab.group.AiVaultSessionDropLayer.sessionHostMismatchUnsupported',
            'This session belongs to a different host. Drop it onto a workspace on the same host.'
          )
        )
        return true
      }

      const showQueuedToast = (): void => {
        toast.success(
          translate(
            'auto.components.tab.group.AiVaultSessionDropLayer.sessionQueued',
            'Session queued'
          )
        )
      }
      if (!payload.sessionFilePath || !payload.sessionExecutionHostId) {
        toast.error(
          translate(
            'auto.components.tab.group.AiVaultSessionDropLayer.oldPayload',
            'This session was dragged from an older Orca window. Resume it from Session History instead.'
          )
        )
        return true
      }
      const preparation = prepareAiVaultTerminalResumeRequest({
        agent: payload.agent,
        sessionId: payload.sessionId,
        filePath: payload.sessionFilePath,
        executionHostId: payload.sessionExecutionHostId,
        codexHome: payload.codexHome ?? null
      })
      void preparation
        .then((result) => {
          const startup = result.useRealCodexHome
            ? payload.realHomeStartup
            : result.substituteCodexHome
              ? buildAiVaultDropRepinStartup({
                  state: useAppStore.getState(),
                  payload,
                  substituteCodexHome: result.substituteCodexHome,
                  worktreeId
                })
              : payload
          if (!startup) {
            // Refuse old payloads that cannot repin the startup command; silently using another account’s home is unsafe.
            throw new Error(
              result.substituteCodexHome
                ? translate(
                    'auto.components.tab.group.AiVaultSessionDropLayer.legacyDragCannotRetarget',
                    'This session was dragged from an older Orca window, so Orca cannot retarget it to the selected Codex account. Resume it from the Session History panel instead.'
                  )
                : translate(
                    'auto.components.tab.group.AiVaultSessionDropLayer.legacyDragPrepareFailed',
                    'Orca could not prepare this legacy Codex session. Retry resume.'
                  )
            )
          }
          const providerSession = getAiVaultAgentProviderSession({
            agent: payload.agent,
            sessionId: payload.sessionId,
            filePath: payload.sessionFilePath,
            codexHome: result.useRealCodexHome
              ? null
              : (result.substituteCodexHome ?? payload.codexHome)
          })
          const launchResult = launchAiVaultSessionInNewTab({
            agent: payload.agent,
            worktreeId,
            command: startup.command,
            ...(payload.sessionCwd ? { cwd: payload.sessionCwd } : {}),
            ...(startup.env ? { env: startup.env } : {}),
            ...(startup.envToDelete ? { envToDelete: startup.envToDelete } : {}),
            ...(startup.launchConfig ? { launchConfig: startup.launchConfig } : {}),
            ...(providerSession ? { providerSession } : {}),
            targetGroupId: dropTarget.groupId,
            splitDirection: dropTarget.zone === 'center' ? undefined : dropTarget.zone
          })
          if (launchResult.tabId === null) {
            void launchResult.runtimeLaunch.then((outcome) => {
              if (outcome.status === 'failed') {
                toast.error(
                  (outcome.message
                    ? describeAiVaultResumeFailure(new Error(outcome.message), payload.agent)
                    : null) ||
                    translate(
                      'auto.lib.launch.agent.in.new.tab.11cce5cc77',
                      'Could not launch {{value0}} in a new terminal.',
                      { value0: payload.agent }
                    )
                )
                return
              }
              showQueuedToast()
            })
            return
          }
          showQueuedToast()
        })
        .catch((error: unknown) => {
          toast.error(describeAiVaultResumeFailure(error, payload.agent))
        })
      return true
    },
    [clearDragState, updateTarget, worktreeId]
  )

  useEffect(() => {
    if (!enabled) {
      setIsDragActive(false)
      setTarget(null)
      return
    }

    const markDragActive = (): void => {
      setIsDragActive(true)
    }

    const markIfVaultDrag = (event: DragEvent): void => {
      if (event.dataTransfer && hasAiVaultSessionDragData(event.dataTransfer)) {
        markDragActive()
      }
    }

    const handleWindowDragOver = (event: DragEvent): void => {
      if (!event.dataTransfer || !hasAiVaultSessionDragData(event.dataTransfer)) {
        return
      }
      markDragActive()
      if (updateTarget(event.dataTransfer, { x: event.clientX, y: event.clientY })) {
        event.preventDefault()
        event.stopPropagation()
        event.dataTransfer.dropEffect = 'copy'
      }
    }
    const handleWindowDragLeave = (event: DragEvent): void => {
      if (event.relatedTarget === null) {
        setIsDragActive(false)
        setTarget(null)
      }
    }

    const handleWindowDrop = (event: DragEvent): void => {
      if (!event.dataTransfer || !hasAiVaultSessionDragData(event.dataTransfer)) {
        return
      }
      // Electron sometimes accepts dragover on the overlay but skips React's
      // delegated drop handler; capture keeps the visible target and action in sync.
      if (handleSessionDrop(event.dataTransfer, { x: event.clientX, y: event.clientY })) {
        event.preventDefault()
        event.stopPropagation()
      } else {
        // Another owner may still consume this payload in its capture listener.
        setIsDragActive(false)
        setTarget(null)
      }
    }

    window.addEventListener('dragenter', markIfVaultDrag, true)
    window.addEventListener('dragover', handleWindowDragOver, true)
    window.addEventListener('dragleave', handleWindowDragLeave, true)
    window.addEventListener('drop', handleWindowDrop, true)
    window.addEventListener('drop', clearDragState)
    window.addEventListener('dragend', clearDragState, true)
    window.addEventListener(AI_VAULT_SESSION_DRAG_START_EVENT, markDragActive)
    window.addEventListener(AI_VAULT_SESSION_DRAG_END_EVENT, clearDragState)
    return () => {
      window.removeEventListener('dragenter', markIfVaultDrag, true)
      window.removeEventListener('dragover', handleWindowDragOver, true)
      window.removeEventListener('dragleave', handleWindowDragLeave, true)
      window.removeEventListener('drop', handleWindowDrop, true)
      window.removeEventListener('drop', clearDragState)
      window.removeEventListener('dragend', clearDragState, true)
      window.removeEventListener(AI_VAULT_SESSION_DRAG_START_EVENT, markDragActive)
      window.removeEventListener(AI_VAULT_SESSION_DRAG_END_EVENT, clearDragState)
    }
  }, [clearDragState, enabled, handleSessionDrop, updateTarget])

  return (
    <div
      ref={layerRef}
      aria-hidden="true"
      data-ai-vault-session-drop-layer="true"
      data-worktree-id={worktreeId}
      className="absolute inset-0 z-[10000] pointer-events-none"
    >
      {isDragActive && target ? (
        <div className="tab-drop-overlay absolute" style={target.overlayStyle} />
      ) : null}
    </div>
  )
}
