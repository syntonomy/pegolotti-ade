import { SquareTerminal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { ResumeInNewCliTooltipText } from '../session-actions/ai-vault-session-cli-fork-copy'

export function ResumeInNewTerminalButton({
  onResume
}: {
  onResume: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="secondary"
          size="xs"
          draggable={false}
          onClick={(event) => {
            event.stopPropagation()
            onResume()
          }}
          className="shrink-0"
        >
          <SquareTerminal className="size-3.5" />
          {t(
            'auto.components.right.sidebar.AiVaultSessionRow.resumeInNewCli',
            'Resume in New Terminal'
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        <ResumeInNewCliTooltipText />
      </TooltipContent>
    </Tooltip>
  )
}
