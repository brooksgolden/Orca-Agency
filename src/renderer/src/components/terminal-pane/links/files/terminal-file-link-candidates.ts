import type { FileLinkTarget } from './terminal-file-link-target'

export type ClickedFileLink = FileLinkTarget & {
  pathText: string
  cachedExists: boolean | undefined
  hasOscLink: boolean
  /** Opens only once the host has found its file. */
  guess: boolean
}

export function shortestPath(links: ClickedFileLink[]): ClickedFileLink | undefined {
  return links.reduce<ClickedFileLink | undefined>(
    (best, link) => (!best || link.pathText.length < best.pathText.length ? link : best),
    undefined
  )
}

export function longestPath(links: ClickedFileLink[]): ClickedFileLink | undefined {
  return links.reduce<ClickedFileLink | undefined>(
    (best, link) => (!best || link.pathText.length > best.pathText.length ? link : best),
    undefined
  )
}
