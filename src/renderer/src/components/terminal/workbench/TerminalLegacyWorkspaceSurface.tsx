import { TerminalLegacyTerminalPanes } from './TerminalLegacyTerminalPanes'
import { TerminalLegacyBrowserPanes } from './TerminalLegacyBrowserPanes'
import { TerminalLegacyEditorSurface } from './TerminalLegacyEditorSurface'
import type { TerminalController } from './use-terminal-controller'
import { useAppStore } from '@/store'
import { isPegolottiGuided } from '@/app-shell/use-pegolotti-expert-mode'

export function TerminalLegacyWorkspaceSurface({
  controller
}: {
  controller: TerminalController
}): React.JSX.Element | null {
  const guided = useAppStore((state) => isPegolottiGuided(state.settings))
  if (controller.effectiveActiveLayout || controller.anyMountedWorktreeHasLayout) {
    return null
  }
  return (
    <>
      <TerminalLegacyTerminalPanes controller={controller} visible={!guided} />
      <TerminalLegacyBrowserPanes controller={controller} visible={!guided} />
      <TerminalLegacyEditorSurface controller={controller} />
    </>
  )
}
