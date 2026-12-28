import { GEMINI_IDLE, GEMINI_PERMISSION, GEMINI_WORKING } from './agent-title-glyphs'
import { GROK_PERMISSION_TITLE, GROK_WORKING_TITLE } from './agent-title-core'

/** Title stamps owned by the Gemini, Qoder and Grok title writers. Split out to keep agent-title-status.ts under its line cap. */
export const GEMINI_DISPLAY_LABEL = 'Gemini CLI'
export const QODER_DISPLAY_LABEL = 'Qoder CLI'
export const QODER_CN_DISPLAY_LABEL = 'Qoder CLI CN'
export const QODER_TITLE_GLYPHS = {
  working: GEMINI_WORKING,
  permission: '▲',
  idle: GEMINI_IDLE
} as const
const DESTRUCTIVE_TITLE_STAMPS: ReadonlySet<string> = new Set([
  ...[GEMINI_WORKING, GEMINI_PERMISSION, GEMINI_IDLE].map(
    (glyph) => `${glyph} ${GEMINI_DISPLAY_LABEL}`
  ),
  ...Object.values(QODER_TITLE_GLYPHS).flatMap((glyph) =>
    [QODER_DISPLAY_LABEL, QODER_CN_DISPLAY_LABEL].map((label) => `${glyph} ${label}`)
  ),
  GROK_WORKING_TITLE,
  GROK_PERMISSION_TITLE
])

export function isNormalizedAgentTitleStamp(title: string): boolean {
  return DESTRUCTIVE_TITLE_STAMPS.has(title)
}
