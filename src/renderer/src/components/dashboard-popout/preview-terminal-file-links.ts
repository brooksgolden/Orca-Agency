import type { ILink, Terminal } from '@xterm/xterm'
import {
  createFilePathLinkProvider,
  installFilePathLinkClickFallback,
  type LinkHandlerDeps
} from '../terminal-pane/links/files/terminal-link-handlers'
import { getTerminalFileOpenHint } from '../terminal-pane/links/terminal-link-open-hints'
import { handleOscLink } from '../terminal-pane/links/terminal-osc-link-routing'
import { createPreviewTerminalLinkContext } from './preview-terminal-link-context'
import type { PreviewTerminalWorkspace } from './agent-terminal-preview-props'
import { parseOsc7 } from '../terminal-pane/emulation/parse-osc7'
import { extractUncHost } from '../terminal-pane/host-files/unc-host'
import { installGuardedLinkProviderRegistration } from '@/lib/pane-manager/terminal-input/terminal-link-provider-guard'

/** Each connection owns its links; stale hover callbacks cannot open another card's files. */
export function installPreviewTerminalFileLinks(
  terminal: Terminal,
  args: {
    container: HTMLElement
    workspace?: PreviewTerminalWorkspace
    isCurrent: () => boolean
  }
): () => void {
  let disposed = false
  // Guard providers before registration; xterm can throw on pathological wrapped lines and escape to window.onerror.
  installGuardedLinkProviderRegistration(terminal)
  const isCurrent = (): boolean => !disposed && args.container.isConnected && args.isCurrent()
  const context = args.workspace
    ? createPreviewTerminalLinkContext(args.workspace, isCurrent)
    : null
  if (!context) {
    return () => {
      disposed = true
    }
  }

  const tooltip = document.createElement('div')
  tooltip.className = 'pane-link-tooltip xterm-hover'
  tooltip.style.display = 'none'
  args.container.appendChild(tooltip)
  let cwd = context.startupCwd
  const osc7 = terminal.parser.registerOscHandler(7, (data) => {
    if (context.isCurrent()) {
      cwd = parseOsc7(data, { uncHost: extractUncHost(context.startupCwd) }) ?? cwd
    }
    return true
  })
  const deps: LinkHandlerDeps = {
    ...context,
    getPaneLinkCwd: () => cwd,
    managerRef: { current: { getPanes: () => [{ id: 0, terminal, linkTooltip: tooltip }] } },
    linkProviderDisposablesRef: { current: new Map() },
    pathExistsCache: new Map(),
    getLinkActionContext: () => null
  }
  const fileLinks = createFilePathLinkProvider(0, deps, getTerminalFileOpenHint(false))
  const provider = terminal.registerLinkProvider({
    provideLinks: (line, callback) =>
      fileLinks.provideLinks(line, (links) =>
        callback(
          context.isCurrent()
            ? links?.map((link): ILink => ({
                ...link,
                activate: (...activation) => {
                  if (context.isCurrent()) {
                    link.activate(...activation)
                  }
                }
              }))
            : []
        )
      )
  })
  const fallback = installFilePathLinkClickFallback(0, terminal, deps, () => [])
  const previousHandler = terminal.options.linkHandler
  terminal.options.linkHandler = {
    ...previousHandler,
    allowNonHttpProtocols: true,
    activate: (event, text, range) => {
      if (!context.isCurrent()) {
        return
      }
      if (/^https?:\/\//i.test(text)) {
        previousHandler?.activate(event, text, range)
        return
      }
      if (
        handleOscLink(text, event, {
          ...context,
          startupCwd: cwd,
          actionDestinations: context.getActionDestinations()
        })
      ) {
        terminal.clearSelection()
      }
    }
  }
  return () => {
    disposed = true
    provider.dispose()
    osc7.dispose()
    fallback.dispose()
    terminal.options.linkHandler = previousHandler
    tooltip.remove()
  }
}
