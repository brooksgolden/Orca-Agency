import type { PreloadApi } from '../../../../../preload/api-types'
import type { WebChatReadMarks } from './web-chat-read-mark-storage'

export type UIUpdates = Parameters<PreloadApi['ui']['set']>[0]
export type WebUiApi = NonNullable<PreloadApi['ui']> & {
  setPersistedUIWithAck: (
    updates: UIUpdates,
    marks: Partial<WebChatReadMarks>,
    baseline: WebChatReadMarks
  ) => { marks: WebChatReadMarks; request: Promise<void> }
}
