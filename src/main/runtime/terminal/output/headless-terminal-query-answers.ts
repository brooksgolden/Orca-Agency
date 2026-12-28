import { OrcaRuntimeWithSerializeMainTerminalBuffer } from './terminal-buffer-operations'
import { shouldModelAnswerHiddenPtyQueries } from './terminal-model-query-authority'

export abstract class OrcaRuntimeWithHeadlessQueryAnswers extends OrcaRuntimeWithSerializeMainTerminalBuffer {
  /** Capture reply ownership synchronously at ingestion; never re-read it when the queued write runs. */
  protected shouldAnswerQueriesForLiveChunk(ptyId: string): boolean {
    return shouldModelAnswerHiddenPtyQueries({
      ptyId,
      settings: this.store?.getSettings(),
      hasRemoteViewSubscriber: this.hasRemoteTerminalViewSubscriber(ptyId)
    })
  }

  /** True when this PTY's queries go unanswered unless its single receiving remote view answers them. */
  isSoleRemoteTerminalQueryOwner(ptyId: string): boolean {
    return (
      this.terminalViewSubscribers.remoteAnsweringQueriesCount(ptyId) === 1 &&
      shouldModelAnswerHiddenPtyQueries({
        ptyId,
        settings: this.store?.getSettings(),
        hasRemoteViewSubscriber: false
      })
    )
  }

  /** Answer stateless queries a sole remote view owned at ingestion but will never receive. */
  answerYieldedTerminalQueries(ptyId: string, statelessQueryData: string): void {
    const state = this.headlessTerminals.get(ptyId)
    if (!state) {
      return
    }
    state.writeChain = state.writeChain
      .then(async () => {
        // Why drop, not retry: injecting mid-escape corrupts live parsing, and a deferred reply risks arriving after the query timed out.
        if (state.emulator.partialEscapeTailAnsi === '') {
          await state.emulator.write(statelessQueryData, { forwardQueryReplies: true })
        }
      })
      .catch(() => {})
  }
}
