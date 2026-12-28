import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTestStore } from '../testing/app-store-test-fixture'
import type { ProjectGroup } from '../../../../shared/project/groups/project-group-types'
import { getDefaultSettings } from '../../../../shared/orca-profiles/constants'
import { callRuntimeRpc } from '../../runtime/rpc/calls/runtime-rpc-call'

vi.mock('../../runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: vi.fn() }))
afterEach(() => vi.unstubAllGlobals())

const projectGroup: ProjectGroup = {
  id: 'group-1',
  name: 'Platform',
  parentPath: null,
  parentGroupId: null,
  createdFrom: 'manual',
  tabOrder: 0,
  isCollapsed: false,
  color: null,
  createdAt: 1,
  updatedAt: 1
}

describe('project group owner routing', () => {
  it.each([undefined, 'local', { parentPath: '/workspace/client', hostId: 'local' }] as const)(
    'creates a local group with options %j despite remote focus',
    async (options) => {
      const parentPath = typeof options === 'object' ? options.parentPath : null
      const group = { ...projectGroup, parentPath }
      const create = vi.fn().mockResolvedValue(group)
      const update = vi.fn(async ({ updates }) => ({ ...group, ...updates }))
      vi.stubGlobal('api', { projectGroups: { create, update } })
      const store = createTestStore()
      store.setState({
        settings: { ...getDefaultSettings('/Users/test'), activeRuntimeEnvironmentId: 'env-1' }
      })

      await expect(store.getState().createProjectGroup('Platform', options)).resolves.toMatchObject(
        {
          ...group,
          executionHostId: 'local',
          tabOrder: expect.any(Number)
        }
      )
      expect(store.getState().projectGroups).toMatchObject([
        { ...group, executionHostId: 'local', tabOrder: expect.any(Number) }
      ])
      expect(create).toHaveBeenCalledWith({
        name: 'Platform',
        parentPath: parentPath ?? undefined,
        connectionId: undefined,
        createdFrom: 'manual'
      })
      expect(callRuntimeRpc).not.toHaveBeenCalled()
    }
  )
})
