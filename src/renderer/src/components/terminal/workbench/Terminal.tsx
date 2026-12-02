import React from 'react'
import { TerminalSurface } from './TerminalSurface'
import { useTerminalController } from './use-terminal-controller'

function Terminal({
  pegolottiConversation = false,
  onClosePegolottiPanel
}: {
  pegolottiConversation?: boolean
  onClosePegolottiPanel?: () => void
}): React.JSX.Element | null {
  return (
    <TerminalSurface
      controller={useTerminalController()}
      pegolottiConversation={pegolottiConversation}
      onClosePegolottiPanel={onClosePegolottiPanel}
    />
  )
}

export default React.memo(Terminal)
