import { useEffect, useMemo } from 'react'
import { useShallow } from '@/store/shallow'
import { composeActiveTerminalTheme } from '@/components/terminal-pane/appearance/terminal-appearance'
import {
  resolveEffectiveTerminalAppearance,
  terminalSettingsUnderForcedColors
} from '@/lib/terminal/appearance/terminal-theme'
import { buildPreviewLiveAppearanceOptions } from '../../standalone-terminal/rendering/preview-terminal-options'
import { syncPreviewTerminalLigatures } from '../../standalone-terminal/rendering/preview-terminal-ligatures'
import type { ITheme, Terminal } from '@xterm/xterm'
import type { useForcedColorsPalette } from '@/hooks/theme/use-forced-colors-palette'
import type { useEffectiveMacOptionAsAlt } from '@/lib/keyboard-layout/use-effective-mac-option-as-alt'

type LiveAppearanceArgs = Parameters<typeof buildPreviewLiveAppearanceOptions>

export function useAgentTerminalPreviewTheme(
  settings: LiveAppearanceArgs[0],
  systemPrefersDark: boolean,
  forcedColors: ReturnType<typeof useForcedColorsPalette>
) {
  const {
    terminalTheme: composedTheme,
    terminalMode,
    terminalForcedColors
  } = useMemo(() => {
    if (!settings) {
      return { terminalTheme: null, terminalMode: 'dark' as const, terminalForcedColors: false }
    }
    const appearance = resolveEffectiveTerminalAppearance(settings, systemPrefersDark, forcedColors)
    const theme = composeActiveTerminalTheme(
      appearance.theme,
      terminalSettingsUnderForcedColors(settings, appearance)
    )
    return {
      terminalTheme: theme,
      terminalMode: appearance.mode,
      terminalForcedColors: appearance.forcedColors
    }
  }, [settings, systemPrefersDark, forcedColors])
  // Settings arrive as cloned snapshots; compare theme values before reapplying.
  const retainTheme = useShallow((theme: ITheme | null) => theme)
  const terminalTheme = retainTheme(composedTheme)
  return { terminalTheme, terminalMode, terminalForcedColors }
}

export function useAgentTerminalPreviewLiveAppearance({
  terminalRef,
  boxFitRef,
  gridClaimRef,
  settings,
  terminalFontLoadKey,
  macOptionAsAlt,
  terminalTheme,
  terminalMode,
  terminalForcedColors,
  fontSize
}: {
  terminalRef: { readonly current: Terminal | null }
  boxFitRef: { readonly current: { schedule: () => void } | null }
  gridClaimRef: { readonly current: { schedule: () => void } | null }
  settings: LiveAppearanceArgs[0]
  terminalFontLoadKey: unknown
  macOptionAsAlt: ReturnType<typeof useEffectiveMacOptionAsAlt>
  terminalTheme: LiveAppearanceArgs[2]
  terminalMode: LiveAppearanceArgs[3]['mode']
  terminalForcedColors: LiveAppearanceArgs[3]['forcedColors']
  fontSize: LiveAppearanceArgs[4]
}): void {
  // Apply appearance, font, ligature, theme and OS Option-as-Alt changes without reconnecting the PTY or repainting its snapshot.
  useEffect(() => {
    const terminal = terminalRef.current
    if (!terminal) {
      return
    }
    Object.assign(
      terminal.options,
      buildPreviewLiveAppearanceOptions(
        settings,
        macOptionAsAlt === 'true',
        terminalTheme,
        {
          mode: terminalMode,
          forcedColors: terminalForcedColors
        },
        fontSize
      )
    )
    syncPreviewTerminalLigatures(terminal, settings)
    boxFitRef.current?.schedule()
    gridClaimRef.current?.schedule()
  }, [
    terminalRef,
    boxFitRef,
    gridClaimRef,
    settings,
    terminalFontLoadKey,
    macOptionAsAlt,
    terminalTheme,
    terminalMode,
    terminalForcedColors,
    fontSize
  ])
}
