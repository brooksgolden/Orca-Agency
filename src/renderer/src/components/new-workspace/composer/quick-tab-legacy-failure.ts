import { toast } from 'sonner'
import {
  formatWorkspaceCreateError,
  getWorkspaceCreateErrorToastMessage
} from '@/lib/workspace/creation/workspace-create-error-format'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store/index'
import type { useComposerState } from '@/hooks/useComposerState'
import type { ComposerModalData } from './composer-modal-data'

type QuickAgentPick = Omit<NonNullable<ComposerModalData['recovery']>, 'note'>

/** Shows the reopen toast when the legacy create path fails, unless the submission was cancelled. */
export function reportQuickTabLegacyPreparationFailure(args: {
  error: Parameters<typeof formatWorkspaceCreateError>[0]
  isSubmissionCancelled: () => boolean
  modalData: ComposerModalData
  cardProps: ReturnType<typeof useComposerState>['cardProps']
  quickAgent: NonNullable<ComposerModalData['recovery']>['agent']
  quickAgentPick: QuickAgentPick
}): void {
  const { error, isSubmissionCancelled, modalData, cardProps, quickAgent, quickAgentPick } = args
  if (isSubmissionCancelled()) {
    return
  }
  const snapshot = {
    ...modalData,
    prefilledName: cardProps.name,
    initialRepoId: cardProps.repoId,
    initialBaseBranch: cardProps.baseBranch,
    initialWorkspaceTarget:
      cardProps.selectedProjectId && cardProps.selectedRepoExecutionHostId
        ? {
            projectId: cardProps.selectedProjectId,
            hostId: cardProps.selectedRepoExecutionHostId,
            projectHostSetupId: cardProps.selectedProjectHostSetupId ?? null
          }
        : modalData.initialWorkspaceTarget,
    linkedWorkItem: cardProps.linkedWorkItem,
    recovery: { ...quickAgentPick, agent: quickAgent, note: cardProps.note }
  }
  toast.error(getWorkspaceCreateErrorToastMessage(formatWorkspaceCreateError(error)), {
    action: {
      label: translate('auto.lib.composerCreateHandoff.reopen', 'Reopen'),
      onClick: () => {
        if (!isSubmissionCancelled() && useAppStore.getState().activeModal === 'none') {
          useAppStore.getState().openModal('new-workspace-composer', snapshot)
        }
      }
    }
  })
}
