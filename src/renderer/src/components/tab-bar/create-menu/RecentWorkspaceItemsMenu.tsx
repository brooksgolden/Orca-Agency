import React, { useState } from 'react'
import { Globe } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import {
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from '@/components/ui/dropdown-menu'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import { FileTypeIcon } from '@/components/icons/FileTypeIcon'
import { useAiVaultSessionLaunchActions } from '../../right-sidebar/ai-vault/session-actions/ai-vault-session-launch-actions'
import type { ChatSidebarRow } from '@/components/sidebar/chat-sidebar-types'
import {
  recentItemKey,
  type RecentFileItem,
  type RecentWebsiteItem
} from '@/lib/recent-workspace-items/recent-workspace-items-model'
import { agentTypeToIconAgent } from '../../../../../shared/agent-status/presentation/agent-type-icon-agent'
import { formatShortTimeAgo } from '../../../../../shared/time-format/short-time-ago'
import { loadRecentAgentRows, resumeRecentAgentInGroup } from './recent-agents'
import { loadRecentFileItems, openRecentFile, openRecentWebsite } from './recent-files'

/** The "Recent Files" and "Recent Agents" submenus; each list is built only while its submenu is open. */
export function RecentWorkspaceItemsMenu({
  worktreeId,
  groupId
}: {
  worktreeId: string
  groupId: string
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          {t('auto.components.tab.bar.RecentWorkspaceItemsMenu.recentFiles', 'Recent Files')}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          <RecentFilesList worktreeId={worktreeId} groupId={groupId} />
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          {t('auto.components.tab.bar.RecentWorkspaceItemsMenu.recentAgents', 'Recent Agents')}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          <RecentAgentsList worktreeId={worktreeId} groupId={groupId} />
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </>
  )
}

function RecentFilesList({ worktreeId, groupId }: { worktreeId: string; groupId: string }) {
  const t = useTranslate()
  const [items] = useState(() => loadRecentFileItems(worktreeId))
  if (items.length === 0) {
    return (
      <DropdownMenuItem variant="launch" disabled>
        {t('auto.components.tab.bar.RecentWorkspaceItemsMenu.noRecentFiles', 'No recent files')}
      </DropdownMenuItem>
    )
  }
  return (
    <>
      {items.map((item) =>
        item.kind === 'file' ? (
          <RecentFileRow
            key={recentItemKey(worktreeId, item)}
            item={item}
            onSelect={() => openRecentFile(item, worktreeId, groupId)}
          />
        ) : (
          <RecentWebsiteRow
            key={recentItemKey(worktreeId, item)}
            item={item}
            onSelect={() => openRecentWebsite(item, worktreeId, groupId)}
          />
        )
      )}
    </>
  )
}

function RecentFileRow({ item, onSelect }: { item: RecentFileItem; onSelect: () => void }) {
  const { name, folder } = splitFilePath(item.filePath)
  return (
    <DropdownMenuItem variant="launch" onSelect={onSelect} title={item.filePath}>
      <FileTypeIcon filePath={item.filePath} className="size-3.5 shrink-0" />
      <span className="min-w-0 truncate">{name}</span>
      {folder ? (
        <span className="min-w-0 shrink truncate text-xs text-muted-foreground">{folder}</span>
      ) : null}
    </DropdownMenuItem>
  )
}

function RecentWebsiteRow({ item, onSelect }: { item: RecentWebsiteItem; onSelect: () => void }) {
  const host = hostnameOf(item.url)
  return (
    <DropdownMenuItem variant="launch" onSelect={onSelect} title={item.url}>
      <Globe className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 truncate">{item.title || host}</span>
      {item.title && host ? (
        <span className="min-w-0 shrink truncate text-xs text-muted-foreground">{host}</span>
      ) : null}
    </DropdownMenuItem>
  )
}

function RecentAgentsList({ worktreeId, groupId }: { worktreeId: string; groupId: string }) {
  const t = useTranslate()
  const { handleResume } = useAiVaultSessionLaunchActions({
    activeWorktree: null,
    activeWorktreeId: null,
    targetState: useAppStore.getState()
  })
  const [rows] = useState(() => loadRecentAgentRows(worktreeId))
  if (rows.length === 0) {
    return (
      <DropdownMenuItem variant="launch" disabled>
        {t('auto.components.tab.bar.RecentWorkspaceItemsMenu.noRecentAgents', 'No recent agents')}
      </DropdownMenuItem>
    )
  }
  return (
    <>
      {rows.map((row) => (
        <RecentAgentRow
          key={row.id}
          row={row}
          onSelect={() => resumeRecentAgentInGroup(row, worktreeId, groupId, handleResume)}
        />
      ))}
    </>
  )
}

function RecentAgentRow({ row, onSelect }: { row: ChatSidebarRow; onSelect: () => void }) {
  const agent = row.agentType ?? row.session?.agent
  return (
    <DropdownMenuItem variant="launch" onSelect={onSelect} title={row.title}>
      <AgentIcon agent={agentTypeToIconAgent(agent)} size={14} />
      <span className="min-w-0 flex-1 truncate">{row.title}</span>
      <span className="text-xs text-muted-foreground">{formatShortTimeAgo(row.timestamp)}</span>
    </DropdownMenuItem>
  )
}

function splitFilePath(filePath: string): { name: string; folder: string } {
  const parts = filePath.split(/[\\/]/).filter(Boolean)
  const name = parts.pop() ?? filePath
  return { name, folder: parts.at(-1) ?? '' }
}

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return ''
  }
}
