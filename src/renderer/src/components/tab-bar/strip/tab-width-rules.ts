// Shared overflow floor; keep the minimum and tab-strip-window.ts stride in sync.
export const TAB_PILL_MIN_WIDTH_PX = 96

// Size pills to their content (capped at 220px by the child cap) with a 96px floor. Why grow from a zero basis:
// equal shares capped at content shrink the widest tabs first, so short titles keep their width while long ones truncate.
// Slot children must not set container-type: inline-size; its containment zeroes the max-content that max-w-max reads.
export const TAB_CONTAINER_WIDTH_CLASSES =
  'w-[160px] min-w-[96px] overflow-hidden min-[1280px]:w-[190px] [&>*]:max-w-[220px]'

// Reserve a stable editing width during inline rename without measuring or storing layout in React.
export const TAB_RENAME_WIDTH_CLASSES =
  'has-[[data-tab-rename-input]]:w-[220px] has-[[data-tab-rename-input]]:max-w-[220px] has-[[data-tab-rename-input]]:flex-none'

export const TAB_LABEL_WIDTH_CLASSES = 'tab-label min-w-0 flex-1 truncate'
