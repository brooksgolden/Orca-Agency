import { useCallback, useMemo } from 'react'
import { useAppStoreFieldsWhen, useAppStoreKey } from '@/store/use-app-store-keys'
import { useAgentPresentation } from './useWorktreeAgentRows'
import {
  createOpenChatBranchSelector,
  isOpenChatBranchesEnabled,
  type OpenChatBranch
} from './worktree-open-chat-branches'
import {
  createOpenChatStoreInputsSelector,
  EMPTY_OPEN_CHAT_STORE_INPUTS
} from './worktree-open-chat-store-inputs'

export function useOpenChatBranchesEnabled(): boolean {
  return useAppStoreKey('settings', isOpenChatBranchesEnabled)
}

/** All open chats of one workspace. Each call touches only that workspace's rows and store slices. */
export function useOpenChatBranches(worktreeId: string): readonly OpenChatBranch[] {
  const liveRows = useAgentPresentation(
    `open-chats\0${worktreeId}`,
    useCallback((projection) => projection.list(worktreeId), [worktreeId])
  )
  const selectInputs = useMemo(() => createOpenChatStoreInputsSelector(worktreeId), [worktreeId])
  const inputs = useAppStoreFieldsWhen(
    true,
    [
      'tabsByWorktree',
      'terminalLayoutsByTabId',
      'sleepingAgentSessionsByPaneKey',
      'activeTabIdByWorktree',
      'repos',
      'settings',
      'worktreesByRepo'
    ],
    selectInputs,
    EMPTY_OPEN_CHAT_STORE_INPUTS
  )
  const selectBranches = useMemo(() => createOpenChatBranchSelector(worktreeId), [worktreeId])
  return useMemo(() => selectBranches(liveRows, inputs), [selectBranches, liveRows, inputs])
}
