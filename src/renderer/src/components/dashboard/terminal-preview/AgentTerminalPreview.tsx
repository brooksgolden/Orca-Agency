import { isRemoteRuntimePtyId } from '../../../../../shared/remote-runtime/remote-runtime-pty-id'
import { nextPreviewTerminalSurfaceId } from '../../dashboard-popout/preview-terminal-surface-id'
import {
  queuePreviewDetach,
  cancelPreviewDetach
} from '../../dashboard-popout/preview-detach-batch'
import { usePreviewTerminalOsFileDropOwner } from '../../dashboard-popout/use-preview-terminal-os-file-drop-owner'
import type { AgentTerminalPreviewProps } from '../../dashboard-popout/agent-terminal-preview-props'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useSystemPrefersDark } from '@/hooks/theme/use-system-prefers-dark'
import { TerminalKittyKeyboardModeTracker } from '../../../../../shared/terminal/protocol/input-modes/terminal-kitty-keyboard-mode-tracker'
import { replayPreviewConnectionSnapshot } from './transport/preview-terminal-snapshot-replay'
import { useEffectiveMacOptionAsAlt } from '@/lib/keyboard-layout/use-effective-mac-option-as-alt'
import {
  buildPreviewTerminalOptions,
  previewAdvertisesKittyKeyboard
} from '../../standalone-terminal/rendering/preview-terminal-options'
import {
  PreviewPhaseOverlay,
  type PreviewPhase
} from '../../dashboard-popout/preview-terminal-phase-overlay'
import { useForcedColorsPalette } from '@/hooks/theme/use-forced-colors-palette'
import { cn } from '@/lib/class-names'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { usePluginFontLoadKey } from '@/store/plugins/appearance/plugin-fonts'
import { createPreviewLivePhaseFrame } from '../../dashboard-popout/preview-terminal-live-phase-frame'
import { createPreviewGridClaim } from './geometry/preview-grid-claim'
import { createPreviewSnapshotGridCheck } from './geometry/preview-snapshot-grid-check'
import { previewSnapshotGrid } from '../../dashboard-popout/preview-snapshot-grid'
import { createPreviewBoxFit, observePreviewBoxResize } from './geometry/preview-terminal-box-fit'
import { openStandaloneTerminal } from '../../standalone-terminal/open-standalone-terminal'
import type { StandaloneTerminal } from '../../standalone-terminal/open-standalone-terminal'
import { terminalPreviewApiFor } from './transport/terminal-preview-api'
import { LinkActionPopover } from '@/components/link-actions/LinkActionPopover'
import { closeLinkActionRequest } from '@/components/link-actions/link-action-request'
import type { LinkActionRequest } from '@/components/link-actions/link-action-request'
import { installDashboardPreviewLinkInteraction } from './links/dashboard-preview-link-interaction'
import type { PreviewTerminalLinkHandler } from '../../standalone-terminal/rendering/preview-terminal-links'
import type { Terminal } from '@xterm/xterm'
import { subscribeToPreview } from './transport/preview-subscription'
import type { DashboardPreviewLinkSource } from './links/dashboard-preview-http-actions'
import {
  useAgentTerminalPreviewLiveAppearance,
  useAgentTerminalPreviewTheme
} from './agent-terminal-preview-appearance'
import {
  installAgentTerminalPreviewTargetInteractions,
  isSamePreviewWorkspace
} from './agent-terminal-preview-target-interactions'
import { PREVIEW_SCROLLBACK_BUFFER_ROWS } from './agent-terminal-preview-geometry'

/** Claim the dialog’s grid, retaining real PTY dimensions when another owner requires scaling; stream input/output through a DOM renderer without WebGL. */
export function AgentTerminalPreview({
  ptyId,
  terminalInput = null,
  className,
  onRequestClose,
  linkSource,
  onBrowserForeground,
  workspace,
  fontSize,
  fitAxis,
  autoFocus = true,
  focusRef,
  detachBatched,
  onPtyGone
}: AgentTerminalPreviewProps & {
  linkSource?: DashboardPreviewLinkSource
  onBrowserForeground?: () => void
}): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null)
  const terminalRef = useRef<Terminal | null>(null)
  const connectionEpochRef = useRef(0)
  const workspaceRef = useRef(workspace)
  const focusOnOpenRef = useRef(autoFocus)
  const onPtyGoneRef = useRef(onPtyGone)
  const fontSizeRef = useRef(fontSize)
  const fileDropRef = usePreviewTerminalOsFileDropOwner({
    ptyId,
    workspace,
    terminalRef,
    connectionEpochRef
  })
  const boxFitRef = useRef<ReturnType<typeof createPreviewBoxFit> | null>(null)
  const gridClaimRef = useRef<ReturnType<typeof createPreviewGridClaim> | null>(null)
  const [linkRequest, setLinkRequest] = useState<LinkActionRequest | null>(null)
  const resolvedLinkSource = linkSource ?? (workspace ? { ...workspace, ptyId } : undefined)
  const linkSourceRef = useRef(resolvedLinkSource)
  const browserForegroundRef = useRef(onBrowserForeground)
  const settings = useAppStoreKey('settings')
  const terminalFontLoadKey = usePluginFontLoadKey(settings?.terminalFontFamily)
  const systemPrefersDark = useSystemPrefersDark()
  const macOptionAsAlt = useEffectiveMacOptionAsAlt(settings?.terminalMacOptionAsAlt)
  // Read live settings without terminal remount, PTY reconnect or snapshot repaint.
  const settingsRef = useRef(settings)
  const macOptionAsAltRef = useRef(macOptionAsAlt)
  const terminalInputRef = useRef(terminalInput)
  const onRequestCloseRef = useRef(onRequestClose)
  const forcedColors = useForcedColorsPalette()
  const { terminalTheme, terminalMode, terminalForcedColors } = useAgentTerminalPreviewTheme(
    settings,
    systemPrefersDark,
    forcedColors
  )
  // The terminal opens with the latest appearance; later changes, an OS contrast switch too, apply in place.
  const appearanceRef = useRef({ theme: terminalTheme, mode: terminalMode, terminalForcedColors })
  // A null snapshot means the serializer cannot find the PTY; show unavailable instead of a blank terminal.
  const [ptyGone, setPtyGone] = useState(false)
  const [phase, setPhase] = useState<PreviewPhase>('connecting')

  // Refresh committed refs in layout before xterm’s next native keydown; passive effects can miss a newly relayed input profile.
  useLayoutEffect(() => {
    linkSourceRef.current = linkSource ?? (workspace ? { ...workspace, ptyId } : undefined)
    workspaceRef.current = workspace
    focusOnOpenRef.current = autoFocus
    onPtyGoneRef.current = onPtyGone
    fontSizeRef.current = fontSize
    browserForegroundRef.current = onBrowserForeground
    settingsRef.current = settings
    macOptionAsAltRef.current = macOptionAsAlt
    terminalInputRef.current = terminalInput
    onRequestCloseRef.current = onRequestClose
    appearanceRef.current = { theme: terminalTheme, mode: terminalMode, terminalForcedColors }
  }, [
    settings,
    macOptionAsAlt,
    terminalInput,
    onRequestClose,
    linkSource,
    ptyId,
    workspace,
    autoFocus,
    onPtyGone,
    fontSize,
    onBrowserForeground,
    terminalTheme,
    terminalMode,
    terminalForcedColors
  ])

  // Mount once per PTY; appearance and font/ligature changes apply live below without reconnecting.
  useEffect(() => {
    setPtyGone(false)
    setPhase('connecting')
    const container = containerRef.current
    if (!container) {
      return
    }
    let disposed = false
    let hasAutoFocused = false
    const surfaceId =
      (detachBatched ? cancelPreviewDetach(ptyId) : null) ?? nextPreviewTerminalSurfaceId()
    const localSurface = !isRemoteRuntimePtyId(ptyId)
    let disposeTargetInteractions: (() => void) | undefined
    let standalone: StandaloneTerminal | null = null
    let terminal: Terminal | null = null
    const previewApi = terminalPreviewApiFor(ptyId)
    let linkDefaults: PreviewTerminalLinkHandler | undefined
    let linkInteraction: ReturnType<typeof installDashboardPreviewLinkInteraction> | null = null
    const sendInput = (data: string): boolean | Promise<boolean> => previewApi.input(ptyId, data)
    const installLinks = (): void => {
      if (!terminal || !linkSourceRef.current) {
        return
      }
      linkInteraction = installDashboardPreviewLinkInteraction(terminal, {
        getSettings: () => settingsRef.current,
        getSource: () => linkSourceRef.current,
        // Grid cards already belong to a workspace and have no dialog to dismiss.
        onForegroundOpen: () =>
          browserForegroundRef.current ?? (workspaceRef.current ? () => {} : undefined),
        request: setLinkRequest,
        sendInput,
        defaultHandlers: linkDefaults
      })
    }
    const linkHandlers = (defaults: PreviewTerminalLinkHandler): PreviewTerminalLinkHandler => {
      linkDefaults = defaults
      return {
        activate: (event, uri, range) => linkInteraction?.handlers.activate(event, uri, range),
        hover: (event, uri, range) => linkInteraction?.handlers.hover?.(event, uri, range),
        leave: (event, uri, range) => linkInteraction?.handlers.leave?.(event, uri, range)
      }
    }
    // Why one read: the xterm's advertisement and its mirror must never disagree.
    const mountTerminalInput = terminalInputRef.current
    // Parse the same output as the pane so input policy sees the TUI’s negotiated kitty flags.
    const kittyKeyboardModes = new TerminalKittyKeyboardModeTracker({
      kittyKeyboard: previewAdvertisesKittyKeyboard(mountTerminalInput)
    })
    const boxFit = createPreviewBoxFit({ container, getTerminal: () => terminal, fitAxis })
    boxFitRef.current = boxFit

    const gridClaim = createPreviewGridClaim({
      ptyId,
      surfaceId,
      container,
      getTerminal: () => terminal,
      // The frame's true size is only known once the claim lands, so re-measure the scale fallback.
      onApplied: () => boxFit.schedule()
    })
    gridClaimRef.current = gridClaim
    // Box growth/shrink (window resize) changes the reachable grid.
    const resizeObserver = observePreviewBoxResize(container, boxFit.schedule, gridClaim.schedule)
    const remeasure = (): void => {
      boxFit.schedule()
      gridClaim.schedule()
    }
    let isUnavailable = false
    let replayCount = 0
    // Why one frame later: the last replay write is parsed but not yet laid out when its callback
    // fires; lifting the veil there shows the old frame.
    const livePhaseFrame = createPreviewLivePhaseFrame({
      isCurrent: () => !disposed && !isUnavailable,
      onLive: () => setPhase('live')
    })
    const invalidateTargets = (): void => {
      connectionEpochRef.current += 1
      disposeTargetInteractions?.()
      disposeTargetInteractions = undefined
    }
    const gridCheck = createPreviewSnapshotGridCheck(container, gridClaim)

    const writeReplayed = (chunk: string, onDone?: () => void, live = false): void => {
      standalone?.write(chunk, {
        live,
        onDone: () => {
          boxFit.schedule()
          onDone?.()
        }
      })
    }

    const replayConnection = (
      connection: Awaited<ReturnType<typeof previewApi.connect>>,
      replaceExisting: boolean
    ): void => {
      setPhase('painting')
      const snap = connection.snapshot!
      invalidateTargets()
      const replayId = ++replayCount
      if (!terminal) {
        standalone = openStandaloneTerminal({
          container,
          options: buildPreviewTerminalOptions({
            settings: settingsRef.current,
            terminalInput: mountTerminalInput,
            macOptionIsMeta: macOptionAsAltRef.current === 'true',
            theme: appearanceRef.current.theme,
            fontSize: fontSizeRef.current,
            appearance: {
              mode: appearanceRef.current.mode,
              forcedColors: appearanceRef.current.terminalForcedColors
            },
            ...previewSnapshotGrid(snap),
            scrollback: PREVIEW_SCROLLBACK_BUFFER_ROWS
          }),
          kittyKeyboardModes,
          sessionKey: ptyId,
          sendInput: (data) =>
            linkInteraction ? linkInteraction.sendInput(data) : sendInput(data),
          ...(linkSourceRef.current ? { linkHandlers } : {}),
          answersQueries: false,
          getSettings: () => settingsRef.current,
          getMacOptionAsAlt: () => macOptionAsAltRef.current,
          getTerminalInput: () => terminalInputRef.current,
          requestClose: () => onRequestCloseRef.current?.()
        })
        if (!standalone) {
          return
        }
        terminal = standalone.terminal
        terminalRef.current = terminal
        installLinks()
        void document.fonts?.ready?.then(remeasure)
      } else if (replaceExisting) {
        // Why: keep the old frame visible during capture, then atomically replace it once the authoritative snapshot arrives.
        const grid = previewSnapshotGrid(snap)
        terminal.resize(grid.cols, grid.rows)
        linkInteraction?.dispose()
        linkInteraction = null
        terminal.reset()
        installLinks()
      }
      const targetWorkspace = workspaceRef.current
      const epoch = connectionEpochRef.current
      const isCurrent = () =>
        !disposed &&
        connectionEpochRef.current === epoch &&
        isSamePreviewWorkspace(workspaceRef.current, targetWorkspace)
      disposeTargetInteractions = installAgentTerminalPreviewTargetInteractions({
        container,
        terminal,
        ptyId,
        targetWorkspace,
        isCurrent,
        getTerminalInput: () => terminalInputRef.current
      })
      replayPreviewConnectionSnapshot({
        snapshot: snap,
        replay: connection.replay,
        kittyKeyboardModes,
        write: (chunk, live) => writeReplayed(chunk, undefined, live)
      })
      writeReplayed('', () => {
        if (!disposed && replayId === replayCount) {
          livePhaseFrame.schedule()
        }
      })
      remeasure()
      if (focusRef) {
        focusRef.current = () => terminal?.focus()
      }
      if (focusOnOpenRef.current && !hasAutoFocused) {
        hasAutoFocused = true
        terminal.focus()
      }
    }

    const releaseTerminal = (): void => {
      invalidateTargets()
      linkInteraction?.dispose()
      linkInteraction = null
      standalone?.dispose()
      standalone = null
      terminal = null
      terminalRef.current = null
    }

    const unsubscribe = subscribeToPreview(
      previewApi,
      ptyId,
      {
        replay: replayConnection,
        write: writeReplayed,
        resetGrid: gridCheck.reset,
        needsFreshGrid: gridCheck.needsFreshGrid,
        refreshing: invalidateTargets,
        available: () => {
          isUnavailable = false
          setPtyGone(false)
        },
        unavailable: (exited) => {
          isUnavailable = true
          setPhase('unavailable')
          if (exited) {
            setPtyGone(true)
            onPtyGoneRef.current?.()
            releaseTerminal()
          }
        }
      },
      {
        surfaceId: localSurface ? surfaceId : undefined,
        detach:
          detachBatched && localSurface
            ? () => queuePreviewDetach(ptyId, surfaceId, previewApi)
            : undefined
      }
    )

    return () => {
      disposed = true
      unsubscribe()
      if (focusRef) {
        focusRef.current = null
      }
      boxFitRef.current = null
      gridClaimRef.current = null
      boxFit.dispose()
      livePhaseFrame.dispose()
      gridClaim.dispose()
      resizeObserver?.disconnect()
      releaseTerminal()
    }
  }, [ptyId, fitAxis, focusRef, detachBatched])

  useAgentTerminalPreviewLiveAppearance({
    terminalRef,
    boxFitRef,
    gridClaimRef,
    settings,
    terminalFontLoadKey,
    macOptionAsAlt,
    terminalTheme,
    terminalMode,
    terminalForcedColors,
    fontSize
  })

  return (
    // Fix the box to the viewport so snapshot geometry cannot resize the dialog; fit/clip the true PTY frame at its cursor end.
    <div
      data-agent-terminal-preview
      className={cn(
        'relative h-[calc(100vh-140px)] w-full overflow-hidden bg-background p-1.5',
        className
      )}
      style={terminalTheme?.background ? { backgroundColor: terminalTheme.background } : undefined}
    >
      {linkRequest ? (
        <LinkActionPopover
          request={linkRequest}
          onClose={(dismissed) =>
            setLinkRequest((current) => closeLinkActionRequest(current, dismissed))
          }
          onOpenSettings={onBrowserForeground ?? null}
        />
      ) : null}
      <PreviewPhaseOverlay
        phase={phase}
        ptyId={ptyId}
        ptyGone={ptyGone}
        background={terminalTheme?.background}
      />
      <div
        ref={fileDropRef}
        data-native-file-drop-target={workspace ? 'rejected' : undefined}
        aria-hidden={ptyGone || undefined}
        className={cn('flex h-full w-full items-end overflow-hidden', ptyGone && 'invisible')}
      >
        <div ref={containerRef} className="origin-bottom-left" />
      </div>
    </div>
  )
}
