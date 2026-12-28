import type { ChatSidebarSettings } from '../../../../shared/chat-sidebar-settings'

/** Automation markers from settings, as Sets for fast lookups. */
export type ChatAutomationMarks = {
  automationChats: ReadonlySet<string>
  humanChats: ReadonlySet<string>
  userResumedTabs: ReadonlySet<string>
}

const NO_IDS: ReadonlySet<string> = new Set()
// Why: a settings array keeps its reference until it changes, so its Set is built once per change.
const idSets = new WeakMap<readonly string[], ReadonlySet<string>>()

function idSet(ids: readonly string[] | undefined): ReadonlySet<string> {
  if (!ids) {
    return NO_IDS
  }
  let set = idSets.get(ids)
  if (!set) {
    set = new Set(ids)
    idSets.set(ids, set)
  }
  return set
}

export function chatAutomationMarks(
  settings: ChatSidebarSettings | undefined
): ChatAutomationMarks {
  return {
    automationChats: idSet(settings?.automationChats),
    humanChats: idSet(settings?.humanChats),
    userResumedTabs: idSet(settings?.userResumedTabs)
  }
}

/**
 * The one automation rule for Chats and open-chat branches. A person's message, or the user
 * reopening the exact tab, keeps a chat. Otherwise an automation marker on any identity hides it.
 * `tabFallbackId` is the tab's fallback id, or null when the chat has no tab.
 */
export function isAutomatedChat(
  marks: ChatAutomationMarks,
  identities: readonly string[],
  tabFallbackId: string | null,
  createdByAutomation = false
): boolean {
  const humanOwned =
    (tabFallbackId !== null && marks.userResumedTabs.has(tabFallbackId)) ||
    identities.some((id) => marks.humanChats.has(id))
  const markedAutomation = identities.some((id) => marks.automationChats.has(id))
  return !humanOwned && (createdByAutomation || markedAutomation)
}
