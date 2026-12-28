// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest'
import type { IDisposable } from '@xterm/xterm'
import { dispatchHibernatedAgentWake as dispatchWake } from '@/lib/agent-session/resume/hibernated-agent-wake-owners'
import { listenForHibernatedAgentWake } from './mounting/hibernated-agent-wake-listener'

describe('listenForHibernatedAgentWake', () => {
  it('wakes the armed bindings of its own worktree on the dispatcher event and records their claims', () => {
    const armed = { dispose: vi.fn(), wakeHibernatedAgentIfArmed: vi.fn(() => 'claude:sess-1') }
    const idle = { dispose: vi.fn(), wakeHibernatedAgentIfArmed: vi.fn(() => null) }
    const plain: IDisposable = { dispose: vi.fn() }
    const panePtyBindingsRef = {
      current: new Map<number, IDisposable>([
        [1, armed],
        [2, idle],
        [3, plain]
      ])
    }
    const dispose = listenForHibernatedAgentWake(
      'wt-1',
      'tab-1',
      () => panePtyBindingsRef.current.values(),
      () => undefined
    )

    const wokenClaimKeys = new Set<string>()
    dispatchWake({ worktreeId: 'wt-other', wokenClaimKeys })
    expect(armed.wakeHibernatedAgentIfArmed).not.toHaveBeenCalled()

    dispatchWake({ worktreeId: 'wt-1', tabIds: ['tab-other'], wokenClaimKeys })
    expect(armed.wakeHibernatedAgentIfArmed).not.toHaveBeenCalled()

    dispatchWake({ worktreeId: 'wt-1', wokenClaimKeys })
    expect(armed.wakeHibernatedAgentIfArmed).toHaveBeenCalledWith(
      wokenClaimKeys,
      undefined,
      undefined
    )
    expect(idle.wakeHibernatedAgentIfArmed).toHaveBeenCalledWith(
      wokenClaimKeys,
      undefined,
      undefined
    )
    expect([...wokenClaimKeys]).toEqual(['claude:sess-1'])

    dispose()
    dispatchWake({ worktreeId: 'wt-1', wokenClaimKeys })
    expect(armed.wakeHibernatedAgentIfArmed).toHaveBeenCalledTimes(1)
  })
})
