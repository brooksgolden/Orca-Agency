// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as CsvFileContentModule from './csv/preview/csv-file-content'
import type * as EditorTabOpenLayoutOwnerModule from '@/store/slices/editor/tabs/editor-tab-open-through-layout-owner'
import { useAppStore } from '@/store'
import { TEST_REPO } from '@/store/repos/repo.test-fixture'
import {
  makeFolderWorkspace,
  makeProjectGroup
} from '../sidebar/workspace-creation/folder/folder-workspace-composer-submit-fixtures'
import { useEditorPanelFileContentLoader } from './loading/useEditorPanelFileContentLoader'
import type { FileContent } from './loading/editor-panel-content-types'
import { createEditorSaveQueue } from './save/queue/editor-save-queue'
import type { EditorSaveQueue } from './save/queue/editor-save-queue-contract'
import type { FileWriteResult } from '../../../../shared/file-write/file-write-disk-precondition'
import type { readEditorCsvFileContent } from './csv/preview/csv-file-content'
import type { writeRuntimeFile } from '../../runtime/files/mutations/runtime-file-mutation-client'
import { getDefaultSettings } from '../../../../shared/orca-profiles/constants'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/workspace/identity/floating-workspace-id'
import { getDiskBaselineSignature } from '../../../../shared/file-write/disk-baseline-signature'
import { attachEditorAutosaveController } from './autosave/editor-autosave-controller'
import { requestEditorFileSave } from './autosave/editor-autosave'

const io = vi.hoisted(() => ({
  read: vi.fn<typeof readEditorCsvFileContent>(),
  write: vi.fn<typeof writeRuntimeFile>()
}))
vi.mock('./csv/preview/csv-file-content', async (original) => ({
  ...(await original<typeof CsvFileContentModule>()),
  readEditorCsvFileContent: io.read
}))
vi.mock('../../runtime/files/mutations/runtime-file-mutation-client', () => ({
  writeRuntimeFile: io.write
}))

// Save ownership uses the local draw path; layout-owner transport has separate integration coverage.
vi.mock('@/store/slices/editor/tabs/editor-tab-open-through-layout-owner', async (original) => ({
  ...(await original<typeof EditorTabOpenLayoutOwnerModule>()),
  openEditorTabThroughLayoutOwner: () => null
}))

const workspaceId = 'folder:mixed'
const filePath = '/root/local/file.ts'
let queue: EditorSaveQueue
const reloads = new Map<string, () => Promise<void>>()

beforeEach(() => {
  reloads.clear()
  io.read.mockReset().mockResolvedValue({ content: 'disk content', isBinary: false })
  io.write.mockReset().mockResolvedValue({ ok: true })
  useAppStore.setState(useAppStore.getInitialState(), true)
  useAppStore.setState({
    settings: { ...getDefaultSettings('/tmp'), editorAutoSave: true, editorAutoSaveDelayMs: 250 },
    folderWorkspaces: [makeFolderWorkspace({ id: 'mixed', folderPath: '/root' })],
    projectGroups: [makeProjectGroup()],
    repos: [
      {
        ...TEST_REPO,
        id: 'child',
        path: '/root/local',
        projectGroupId: 'group-1',
        executionHostId: 'local'
      },
      {
        ...TEST_REPO,
        id: 'remote',
        path: '/root/remote',
        projectGroupId: 'group-1',
        executionHostId: 'ssh:box',
        connectionId: 'box'
      }
    ]
  })
  queue = createEditorSaveQueue(useAppStore)
})

afterEach(() => {
  queue.dispose()
  cleanup()
})

async function loadChild(beforeLoad?: (id: string) => void, expectLoaded = true) {
  const id = await useAppStore.getState().openFile(
    {
      worktreeId: workspaceId,
      filePath,
      relativePath: 'local/file.ts',
      mode: 'edit',
      language: 'typescript',
      runtimeEnvironmentId: null
    },
    { suppressActiveRuntimeFallback: true }
  )
  if (!id) {
    throw new Error('Child editor did not open')
  }
  beforeLoad?.(id)
  let contents: Record<string, FileContent> = {}
  const { result } = renderHook(() =>
    useEditorPanelFileContentLoader({
      fileLoadRetryAttemptsRef: { current: {} },
      fileReadGenerationCounterRef: { current: 0 },
      fileReadGenerationRef: { current: {} },
      outstandingFileReadsRef: { current: {} },
      openFilesRef: {
        get current() {
          return useAppStore.getState().openFiles
        }
      },
      setFileContents: (update) => {
        contents = typeof update === 'function' ? update(contents) : update
      }
    })
  )
  const reload = () => result.current(filePath, id, workspaceId, 'local/file.ts')
  reloads.set(id, reload)
  await act(reload)
  if (expectLoaded) {
    expect(contents[id]).toMatchObject({ content: 'disk content', isBinary: false })
    expect(live(id).lastKnownDiskSignature).toBe(getDiskBaselineSignature('disk content'))
    expect(live(id).operationProvenance).toMatchObject({
      childRepo: { id: 'child', path: '/root/local' }
    })
  }
  return id
}

function live(id: string) {
  const file = useAppStore.getState().openFiles.find((file) => file.id === id)
  if (!file) {
    throw new Error('Missing loaded tab')
  }
  return file
}

function edit(id: string, draft: string) {
  useAppStore.getState().setEditorDraft(id, draft)
  useAppStore.getState().markFileDirty(id, true)
}

describe('loaded child-file save ownership', () => {
  it('recovers a dirty floating/local shared file from a retained restoration hold and saves its draft', async () => {
    const id = await loadChild()
    const floatingId = await useAppStore.getState().openFile(
      {
        worktreeId: FLOATING_TERMINAL_WORKTREE_ID,
        filePath,
        relativePath: filePath,
        runtimeEnvironmentId: null,
        language: 'typescript',
        mode: 'edit'
      },
      { suppressActiveRuntimeFallback: true }
    )
    if (!floatingId) {
      throw new Error('Floating editor did not open')
    }
    edit(id, 'unsaved floating draft')
    useAppStore.getState().setRestoredEditorOwnerMigrationPending(id, true)
    expect(live(floatingId).pendingOwnerMigration).toBe(true)
    const reload = reloads.get(id)
    if (!reload) {
      throw new Error('Missing loaded file reader')
    }
    await act(reload)
    for (const viewId of [id, floatingId]) {
      expect(live(viewId).pendingOwnerMigration).toBeUndefined()
      expect(live(viewId).isDirty).toBe(true)
      expect(useAppStore.getState().editorDrafts[viewId]).toBe('unsaved floating draft')
    }
    const detach = attachEditorAutosaveController(useAppStore)
    try {
      await requestEditorFileSave({ fileId: id })
      expect(io.write).toHaveBeenCalledOnce()
      expect(io.write.mock.calls[0]?.[0]).toMatchObject({ target: { kind: 'local' } })
      expect(io.write.mock.calls[0]?.slice(1, 3)).toEqual([filePath, 'unsaved floating draft'])
      expect(live(id).isDirty).toBe(false)
      expect(live(floatingId).isDirty).toBe(false)
    } finally {
      detach()
    }
  })

  it.each(['failed', 'stale'] as const)(
    'keeps a restoration hold and draft after a %s read',
    async (result) => {
      const id = await loadChild((id) => {
        edit(id, 'retained draft')
        useAppStore.getState().setRestoredEditorOwnerMigrationPending(id, true)
        io.read.mockImplementationOnce(async () => {
          if (result === 'failed') {
            throw new Error('read failed')
          }
          useAppStore.setState((state) => ({
            repos: state.repos.filter((repo) => repo.id !== 'child')
          }))
          return { content: 'disk content', isBinary: false }
        })
      }, false)
      expect(io.read).toHaveBeenCalledOnce()
      expect(live(id).pendingOwnerMigration).toBe(true)
      expect(live(id).isDirty).toBe(true)
      expect(useAppStore.getState().editorDrafts[id]).toBe('retained draft')
      expect(io.write).not.toHaveBeenCalled()
    }
  )

  it('autosaves then drains a queued restart to the acquired child after unrelated sibling removal', async () => {
    const id = await loadChild()
    let finish!: (result: FileWriteResult) => void
    io.write.mockReturnValueOnce(
      new Promise<FileWriteResult>((resolve) => {
        finish = resolve
      })
    )
    edit(id, 'autosave text')
    queue.syncAutoSave()
    await vi.waitFor(() => expect(io.write).toHaveBeenCalledOnce())
    edit(id, 'restart text')
    const pending = queue.queueSave(live(id), 'restart text', 'restart')
    useAppStore.setState((state) => ({ repos: state.repos.filter((repo) => repo.id !== 'remote') }))
    finish({ ok: true })
    await expect(pending).resolves.toBe('written')
    expect(io.write).toHaveBeenCalledTimes(2)
    for (const [context, path] of io.write.mock.calls) {
      expect(context).toMatchObject({ target: { kind: 'local' }, expectedExecutionHostId: 'local' })
      expect(context.connectionId).toBeUndefined()
      expect(path).toBe(filePath)
    }
    expect(io.write.mock.calls.map((call) => call[2])).toEqual(['autosave text', 'restart text'])
    expect(live(id).isDirty).toBe(false)
  })

  it.each(['replaced', 'removed', 'authority'] as const)(
    'refuses a queued restart after the child is %s and retains its draft',
    async (change) => {
      const id = await loadChild()
      const stamp = live(id).operationProvenance
      let finish!: (result: FileWriteResult) => void
      io.write.mockReturnValueOnce(
        new Promise<FileWriteResult>((resolve) => {
          finish = resolve
        })
      )
      edit(id, 'first text')
      const first = queue.queueSave(live(id), 'first text')
      await vi.waitFor(() => expect(io.write).toHaveBeenCalledOnce())
      edit(id, 'retained draft')
      const restart = queue.queueSave(live(id), 'retained draft', 'restart')
      useAppStore.setState((state) => ({
        repos: state.repos.flatMap((repo) =>
          repo.id !== 'child'
            ? [repo]
            : change === 'removed'
              ? []
              : [
                  {
                    ...repo,
                    ...(change === 'replaced'
                      ? { id: 'replacement' }
                      : { executionHostId: 'ssh:other' as const, connectionId: 'other' })
                  }
                ]
        )
      }))
      finish({ ok: true })
      await first
      await expect(restart).resolves.toBe('failed')
      expect(io.write).toHaveBeenCalledOnce()
      expect(live(id).operationProvenance).toBe(stamp)
      expect(useAppStore.getState().editorDrafts[id]).toBe('retained draft')
      expect(live(id).isDirty).toBe(true)
    }
  )
})
