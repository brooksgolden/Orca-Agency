import type { TerminalAgent } from '../../../shared/agent-status/identity/terminal-agent'
import type { TerminalIdentitySource } from '../terminal/identity/terminal-identity-source'
import type { MainSessionTabRows } from '../session-tabs/layout/main-session-tab-rows'
import type { RuntimeMobileSessionTabsSnapshot } from '../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import { RuntimeBotConstructionHooks } from './runtime-bot-construction-hooks'
import type { TerminalHandleAccess } from '../agent-senders/runtime-agent-sender-associations'
import type { TerminalCursorContext } from '../../../shared/terminal/input/terminal-composer-draft'

export abstract class OrcaRuntimeAbstractMembers extends RuntimeBotConstructionHooks {
  protected abstract claimIdleShellPromptForPty(ptyId: string): Promise<boolean>

  protected abstract readCaughtUpCursor(ptyId: string, rows?: number): TerminalCursorContext | null

  protected abstract terminalHandleAccess(): TerminalHandleAccess

  protected abstract readonly terminalIdentity: TerminalIdentitySource

  protected abstract readonly rendererGraphEpoch: number

  protected abstract readonly tabs: TerminalIdentitySource['tabs']

  abstract storeMobileSessionSnapshot(
    worktreeId: string,
    snapshot: RuntimeMobileSessionTabsSnapshot,
    projectedOrder?: MainSessionTabRows
  ): RuntimeMobileSessionTabsSnapshot

  protected abstract hasUnexpectedLaunchComposerText(
    ptyId: string,
    readScreen?: () => readonly string[] | null
  ): boolean

  // Sequence authoritative graph statements to distinguish absent surfaces from unpublished ones.
  protected abstract readonly graphSequence: number

  protected abstract readonly leaves: TerminalIdentitySource['leaves']

  abstract readonly handles: TerminalIdentitySource['handles']

  protected abstract readonly handleByLeafKey: TerminalIdentitySource['leafHandles']

  protected abstract readonly handleByPtyId: TerminalIdentitySource['reverse']

  protected abstract readonly handleByPtyIncarnation: TerminalIdentitySource['incarnations']

  protected abstract readonly syntheticTerminalHandles: TerminalIdentitySource['synthetic']

  /** Rank launch authority first, then foreground evidence for agents Orca did not launch. */
  getPaneTerminalAgent(ptyId: string | null | undefined): TerminalAgent | null {
    const pty = ptyId ? this.ptysById.get(ptyId) : undefined
    return pty?.launchAgent ?? pty?.foregroundAgent ?? pty?.launchCommandAgent ?? null
  }
}
