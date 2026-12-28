export const RECENT_WORKSPACE_ITEMS_STORAGE_KEY = 'orca.recentWorkspaceItems.v1'
export const MAX_RECENT_ITEMS_PER_WORKSPACE = 30
export const MAX_RECENT_WORKSPACES = 50

const MAX_TEXT_LENGTH = 2048
const SENSITIVE_URL_NAMES = new Set([
  'code',
  'state',
  'key',
  'otp',
  'sid',
  'jwt',
  'auth',
  'ticket',
  'nonce',
  'csrf',
  'xsrf',
  'sig',
  'hmac',
  'pwd',
  'passcode',
  'bearer',
  'authorization',
  'credential',
  'credentials',
  'session',
  'apikey'
])
const SENSITIVE_URL_NAME_SUFFIX =
  /(token|secret|password|passwd|signature|session|sessionid|jwt|auth|ticket|otp|apikey|credentials?)$/
const SENSITIVE_PATH_WORDS = new Set([
  'invite',
  'invitation',
  'reset',
  'reset-password',
  'verify',
  'verify-email',
  'verification',
  'magic',
  'magic-link',
  'confirm',
  'activate',
  'unsubscribe',
  'token',
  'auth'
])

export type RecentFileItem = {
  kind: 'file'
  filePath: string
  relativePath: string
  language: string
  runtimeEnvironmentId: string | null
  externalSshTargetId: string | null
  at: number
}

export type RecentWebsiteItem = {
  kind: 'website'
  tabId: string
  url: string
  title: string
  sessionProfileId: string | null
  at: number
}

export type RecentWorkspaceItem = RecentFileItem | RecentWebsiteItem

export type RecentWorkspaceItemsByWorkspace = Record<string, RecentWorkspaceItem[]>

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function isTokenLike(value: string): boolean {
  return (
    value.length >= 24 &&
    /^[A-Za-z0-9]+$/.test(value) &&
    /[0-9]/.test(value) &&
    /[A-Za-z]/.test(value)
  )
}

function isSensitiveUrlName(name: string): boolean {
  const normalized = name.toLowerCase().replace(/[^a-z0-9]/g, '')
  return SENSITIVE_URL_NAMES.has(normalized) || SENSITIVE_URL_NAME_SUFFIX.test(normalized)
}

function hasSensitiveParam(text: string): boolean {
  return text.split(/[?&#;/]/).some((pair) => {
    const eq = pair.indexOf('=')
    const name = eq === -1 ? pair : pair.slice(0, eq)
    const value = eq === -1 ? pair : pair.slice(eq + 1)
    return (name !== '' && isSensitiveUrlName(safeDecode(name))) || isTokenLike(safeDecode(value))
  })
}

function hasSensitivePath(pathname: string): boolean {
  const segments = pathname.split('/').filter(Boolean).map(safeDecode)
  return segments.some(
    (segment, index) =>
      isTokenLike(segment) ||
      (index > 0 && SENSITIVE_PATH_WORDS.has(segments[index - 1].toLowerCase()))
  )
}

/** The URL to keep for a website, or null when it is not a saved web page or looks like it carries a login. */
export function redactRecentWebsiteUrl(raw: string): string | null {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return null
  }
  if (hasSensitiveParam(`${url.search}${url.hash}`) || hasSensitivePath(url.pathname)) {
    return null
  }
  url.username = ''
  url.password = ''
  const redacted = url.toString()
  return redacted.length > MAX_TEXT_LENGTH ? null : redacted
}

export function recentItemKey(worktreeId: string, item: RecentWorkspaceItem): string {
  if (item.kind === 'website') {
    return JSON.stringify(['website', worktreeId, item.url])
  }
  return JSON.stringify([
    'file',
    worktreeId,
    item.filePath,
    item.runtimeEnvironmentId,
    item.externalSshTargetId
  ])
}

/** Puts the item first in its workspace, replacing any older entry for the same file or site. */
export function recordRecentWorkspaceItem(
  byWorkspace: RecentWorkspaceItemsByWorkspace,
  worktreeId: string,
  item: RecentWorkspaceItem
): RecentWorkspaceItemsByWorkspace {
  const key = recentItemKey(worktreeId, item)
  const previous = byWorkspace[worktreeId] ?? []
  const next = [
    item,
    ...previous.filter((entry) => recentItemKey(worktreeId, entry) !== key)
  ].slice(0, MAX_RECENT_ITEMS_PER_WORKSPACE)
  return pruneRecentWorkspaces({ ...byWorkspace, [worktreeId]: next })
}

function pruneRecentWorkspaces(
  byWorkspace: RecentWorkspaceItemsByWorkspace
): RecentWorkspaceItemsByWorkspace {
  const entries = Object.entries(byWorkspace)
  if (entries.length <= MAX_RECENT_WORKSPACES) {
    return byWorkspace
  }
  const newestAt = ([, items]: [string, RecentWorkspaceItem[]]) =>
    Math.max(...items.map((item) => item.at))
  const kept = entries.sort((a, b) => newestAt(b) - newestAt(a)).slice(0, MAX_RECENT_WORKSPACES)
  return Object.fromEntries(kept)
}

/** Drops the files and sites that are open right now; `openUrls` are redacted URLs of open tabs. */
export function excludeOpenRecentItems(
  items: readonly RecentWorkspaceItem[],
  open: {
    files: readonly {
      filePath: string
      runtimeEnvironmentId?: string | null
      externalSshTargetId?: string | null
    }[]
    openUrls: ReadonlySet<string>
  }
): RecentWorkspaceItem[] {
  return items.filter((item) => {
    if (item.kind === 'website') {
      return !open.openUrls.has(item.url)
    }
    return !open.files.some(
      (file) =>
        file.filePath === item.filePath &&
        (file.runtimeEnvironmentId ?? null) === item.runtimeEnvironmentId &&
        (file.externalSshTargetId ?? null) === item.externalSshTargetId
    )
  })
}

export function serializeRecentWorkspaceItems(
  byWorkspace: RecentWorkspaceItemsByWorkspace
): string {
  return JSON.stringify({ version: 1, workspaces: byWorkspace })
}

/** Reads the saved list; anything unexpected is dropped rather than thrown. */
export function parseRecentWorkspaceItems(raw: string | null): RecentWorkspaceItemsByWorkspace {
  if (!raw) {
    return {}
  }
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return {}
  }
  if (!isRecord(data) || data.version !== 1 || !isRecord(data.workspaces)) {
    return {}
  }
  const result: RecentWorkspaceItemsByWorkspace = {}
  for (const [worktreeId, list] of Object.entries(data.workspaces)) {
    if (!worktreeId || !Array.isArray(list)) {
      continue
    }
    const items: RecentWorkspaceItem[] = []
    const seen = new Set<string>()
    for (const value of list) {
      const item = parseRecentWorkspaceItem(value)
      const key = item ? recentItemKey(worktreeId, item) : null
      if (item && key && !seen.has(key) && items.length < MAX_RECENT_ITEMS_PER_WORKSPACE) {
        seen.add(key)
        items.push(item)
      }
    }
    if (items.length > 0) {
      result[worktreeId] = items
    }
  }
  return pruneRecentWorkspaces(result)
}

function parseRecentWorkspaceItem(value: unknown): RecentWorkspaceItem | null {
  if (!isRecord(value) || typeof value.at !== 'number' || !Number.isFinite(value.at)) {
    return null
  }
  if (value.kind === 'file') {
    if (!isBoundedString(value.filePath) || !isBoundedString(value.relativePath)) {
      return null
    }
    return {
      kind: 'file',
      filePath: value.filePath,
      relativePath: value.relativePath,
      language: typeof value.language === 'string' ? value.language.slice(0, 64) : '',
      runtimeEnvironmentId: optionalString(value.runtimeEnvironmentId),
      externalSshTargetId: optionalString(value.externalSshTargetId),
      at: value.at
    }
  }
  if (value.kind === 'website') {
    if (!isBoundedString(value.url) || !isBoundedString(value.tabId)) {
      return null
    }
    const url = redactRecentWebsiteUrl(value.url)
    if (!url) {
      return null
    }
    return {
      kind: 'website',
      tabId: value.tabId,
      url,
      title: typeof value.title === 'string' ? value.title.slice(0, 200) : '',
      sessionProfileId: optionalString(value.sessionProfileId),
      at: value.at
    }
  }
  return null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isBoundedString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_TEXT_LENGTH
}

function optionalString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= 256 ? value : null
}
