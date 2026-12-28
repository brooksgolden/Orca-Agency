import { recordDraft } from '../../record-transitions/keyed-record-transitions'

// Partial test slices may lack a record; a missing record normalizes to {}.
export function omitRecordEntryForTab<T>(
  record: Record<string, T>,
  tabId: string
): Record<string, T> {
  if (!record) {
    return {}
  }
  const draft = recordDraft(record)
  draft.delete(tabId)
  return draft.finish()
}
