// @vitest-environment happy-dom

// Migrated from the retired structured-session harnesses (native-chat-prompt-editor.test-support,
// NativeChatStructuredSession.test-harness, ./pending-worktree-creation). Coverage map:
// - approval prompt reveal over a composer holding a draft: NativeChatApprovalCard.test.tsx
//   "focuses the default answer when the card replaces an empty composer" and
//   "keeps focus on the card when it replaces a focused composer holding a draft".
// - draft retained and handed back when a pending creation's chat closes:
//   worktree-creation-queued-chat-messages.test.ts "go back to the chat's draft when its tab closes".
// The cases below are the ones no current test covers.

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useRef, useState, type JSX, type ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useNativeChatComposerKeyDown } from '@/components/native-chat/composer/editor/use-native-chat-composer-keydown'
import { NativeChatEmptyState } from '@/components/native-chat/host-access/NativeChatEmptyState'
import { structuredAgentSessionReadFailureNotice } from '@/components/native-chat/messages/notices/structured-agent-session-read-failure-notice'

afterEach(() => {
  cleanup()
})

// Plain Enter that IME composition owns must neither submit nor pick a suggestion.
function ImeComposer({ onSend }: { onSend: (text: string) => void }): JSX.Element {
  const [draft, setDraft] = useState('')
  const composing = useRef(false)
  const onKeyDown = useNativeChatComposerKeyDown({
    autocomplete: { mode: 'none' },
    mentionFiles: { files: [], loading: false, failed: false },
    completeMention: () => {},
    activeSuggestion: 0,
    draft,
    isComposing: () => composing.current,
    completePickerItem: () => {},
    dispatchPickerCommand: () => {},
    dismissPicker: () => {},
    interrupt: undefined,
    send: () => onSend(draft),
    setActiveSuggestion: () => {},
    setDraft,
    setCaret: () => {}
  })
  return (
    <textarea
      aria-label="Follow-up"
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onCompositionStart={() => {
        composing.current = true
      }}
      onCompositionEnd={() => {
        composing.current = false
      }}
      onKeyDown={onKeyDown}
    />
  )
}

describe('structured follow-up composer during an IME composition', () => {
  it('does not submit on Enter while the input method is composing, and submits once it ends', () => {
    const onSend = vi.fn()
    render(<ImeComposer onSend={onSend} />)
    const field = screen.getByRole('textbox', { name: 'Follow-up' })

    fireEvent.change(field, { target: { value: 'Fix the bug' } })
    fireEvent.compositionStart(field)
    fireEvent.keyDown(field, { key: 'Enter' })
    act(() => {
      field.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })
      )
    })
    fireEvent.keyDown(field, { key: 'Enter', keyCode: 229 })
    expect(onSend).not.toHaveBeenCalled()

    fireEvent.compositionEnd(field)
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(onSend).toHaveBeenCalledTimes(1)
    expect(onSend).toHaveBeenCalledWith('Fix the bug')
  })
})

// The placeholder shows the error state (no loading cue, no retry spinner) for a final read failure.
function HistoryReadFailure({ reason }: { reason: string }): ReactNode {
  const readFailure = structuredAgentSessionReadFailureNotice({
    code: 'agent_session_journal_unreadable',
    details: { reason }
  } as Parameters<typeof structuredAgentSessionReadFailureNotice>[0])
  return (
    <TooltipProvider>
      <NativeChatEmptyState
        kind="error"
        retrying={!readFailure.final}
        {...(readFailure.named ? { headline: readFailure.text } : {})}
      />
    </TooltipProvider>
  )
}

describe('structured session whose journal cannot be read', () => {
  it.each(['journalCorrupt', 'journalWrittenByNewerOrca'])(
    'shows the final %s failure as the error state instead of a retrying spinner',
    (reason) => {
      const readFailure = structuredAgentSessionReadFailureNotice({
        code: 'agent_session_journal_unreadable',
        details: { reason }
      } as Parameters<typeof structuredAgentSessionReadFailureNotice>[0])
      expect(readFailure.final).toBe(true)
      expect(readFailure.named).toBe(true)
      expect(readFailure.text.length).toBeGreaterThan(0)

      const { container } = render(<HistoryReadFailure reason={reason} />)
      expect(container.textContent).toContain(readFailure.text)
      expect(container.textContent).not.toMatch(/retrying/i)
    }
  )
})
