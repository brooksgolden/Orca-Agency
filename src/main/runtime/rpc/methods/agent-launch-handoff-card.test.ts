import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  createRestTestRig,
  foundRestTestChat,
  type RestTestRig
} from '../../../native-chat/agent-session-wire/host/testing/structured-agent-session-rest-test-rig.test-fixture'
import {
  HOST_TEST_NOW,
  HOST_TEST_SESSION as CALLER
} from '../../../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import { setStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { AgentLaunchResult } from '../../../../shared/agent-launch/contracts/agent-launch-intent'
import type { AgentJournalRenderItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { AgentLaunchReplay } from '../../../../shared/rpc-contract/agent-launch/agent-launch-params'
import type { RpcContext } from '../core'
import { DESKTOP_RPC_CALLER, LOCAL_CLI_RPC_CALLER } from '../callers/rpc-caller-identity'
import { prepareAgentHandoffCard } from './agent-launch/agent-launch-handoff-card'

const TASK = 'fix the full-output stall'
let rig: RestTestRig
let sequence = 0

beforeEach(async () => {
  vi.useFakeTimers({ now: HOST_TEST_NOW, toFake: ['Date'] })
  rig = await createRestTestRig({ idleSweep: { intervalMs: 60_000 } })
  await foundRestTestChat(rig)
  setStructuredAgentSessionHost(rig.host)
})

afterEach(async () => {
  setStructuredAgentSessionHost(null)
  await rig.dispose()
  vi.useRealTimers()
})

function context(overrides: Partial<RpcContext> = {}): RpcContext {
  return {
    runtime: {
      orchestrationSenderNames: {
        sender: (address: string) => ({
          party: { address, terminalHandle: null, orcaSessionId: null },
          name: 'Codex'
        })
      }
    } as RpcContext['runtime'],
    caller: LOCAL_CLI_RPC_CALLER,
    orchestrationCompatibilityEvidence: { agentSessionId: CALLER },
    ...overrides
  }
}

function params(overrides: Record<string, unknown> = {}) {
  return AgentLaunchReplay.parse({
    agent: 'codex',
    target: { kind: 'existing', worktree: 'id:wt-7' },
    operationId: `${HOST_TEST_NOW}-${(++sequence).toString(16).padStart(32, '0')}`,
    ...overrides
  })
}

const result: AgentLaunchResult = {
  outcome: { kind: 'structured', sessionId: 'child-session', handle: 'term_child' },
  worktreeId: 'wt-7',
  receipt: { mode: 'structured', preferred: 'structured', reason: 'requested', detail: 'Chat' },
  prompt: { delivery: 'submit', outcome: 'journaled', messageId: 'message-1' }
}

async function cards() {
  const items: AgentJournalRenderItem[] = []
  await (
    await rig.host.journalReads(CALLER)
  ).visitItems({ kinds: ['agent-handoff'] }, (_id, _sequence, _body, _attribution, item) => {
    items.push(item)
  })
  return items
}

it('returns the actual launch result and records a single durable card for its operation', async () => {
  const request = params({ prompt: { text: TASK, delivery: 'submit' } })
  expect(prepareAgentHandoffCard(request, context())(result)).toBe(result)
  await vi.waitFor(async () => expect(await cards()).toHaveLength(1))
  prepareAgentHandoffCard(request, context())(result)
  await vi.waitFor(async () => expect(await cards()).toHaveLength(1))
  expect((await cards())[0].body).toMatchObject({
    launchId: request.operationId,
    agent: { party: { address: 'orca_session_id:child-session' } },
    task: TASK
  })
})

it('keeps other cards and does not restore a tombstoned card after restarting the journal', async () => {
  const first = params({ prompt: { text: TASK, delivery: 'submit' } })
  const second = params({ prompt: { text: 'second task', delivery: 'submit' } })
  prepareAgentHandoffCard(first, context())(result)
  prepareAgentHandoffCard(
    second,
    context()
  )({
    ...result,
    outcome: { kind: 'terminal', handle: 'term_1' },
    prompt: { delivery: 'submit', outcome: 'handed-to-terminal' }
  })
  await vi.waitFor(async () => expect(await cards()).toHaveLength(2))
  const removed = (await cards()).find(
    (card) => card.body.kind === 'agent-handoff' && card.body.launchId === first.operationId
  )!
  const kept = (await cards()).find(
    (card) => card.body.kind === 'agent-handoff' && card.body.launchId === second.operationId
  )!
  expect(kept.body).toMatchObject({ task: 'second task', agent: { party: { address: 'term_1' } } })
  const journal = rig.host.collaboratorsForTests().sessions.get(CALLER)!.journal
  await journal.appendTombstone(
    { provider: 'orca', clientMessageId: `agent-handoff:${first.operationId}` },
    { fence: rig.store.getConversation(CALLER)!.currentFence }
  )
  const host = await rig.restart()
  const destination = await host.captureAgentStartDestination(CALLER)
  if (!destination || removed.body.kind !== 'agent-handoff') {
    throw new Error('Missing handoff destination or card')
  }
  await host.appendAgentStart(destination, removed.body, removed.observedAt + 10)
  expect(await cards()).toEqual([kept])
})

it.each([
  ['no prompt', {}, undefined],
  [
    'draft',
    { prompt: { text: TASK, delivery: 'draft' } },
    { delivery: 'draft', outcome: 'not-delivered' }
  ],
  ['blank submit', { prompt: { text: ' \t\n ', delivery: 'submit' } }, result.prompt],
  [
    'refused delivery',
    { prompt: { text: TASK, delivery: 'submit' } },
    { delivery: 'submit', outcome: 'not-delivered' }
  ],
  ['missing receipt', { prompt: { text: TASK, delivery: 'submit' } }, undefined]
] as const)('records no submitted task for %s', async (_label, request, prompt) => {
  prepareAgentHandoffCard(params(request), context())({ ...result, prompt })
  await vi.waitFor(async () =>
    expect((await cards()).map((card) => card.body)).toMatchObject([{ task: '' }])
  )
})

it.each([{ caller: DESKTOP_RPC_CALLER }, { orchestrationCompatibilityEvidence: undefined }])(
  'records nothing without a local agent caller',
  async (override) => {
    const append = vi.spyOn(rig.host, 'appendAgentStart')
    prepareAgentHandoffCard(params(), context(override))(result)
    expect(append).not.toHaveBeenCalled()
    expect(await cards()).toEqual([])
  }
)
