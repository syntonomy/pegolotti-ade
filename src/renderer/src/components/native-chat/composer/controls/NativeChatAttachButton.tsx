import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'

/** The composer's + button: picks files to attach. */
export function NativeChatAttachButton({
  disabled,
  onAttach,
  onAttachInvoice
}: {
  disabled?: boolean
  onAttach: () => void
  onAttachInvoice?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  if (onAttachInvoice) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Joindre un fichier"
            disabled={disabled}
            className="pointer-coarse:size-11"
          >
            <Plus className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" side="top">
          <DropdownMenuItem onSelect={onAttachInvoice}>Joindre une facture PDF</DropdownMenuItem>
          <DropdownMenuItem onSelect={onAttach}>Joindre un autre fichier</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t('components.native-chat.composer.attach', 'Attach file')}
          disabled={disabled}
          onClick={onAttach}
          className="pointer-coarse:size-11"
        >
          <Plus className="size-4" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {t('components.native-chat.composer.attach', 'Attach file')}
      </TooltipContent>
    </Tooltip>
  )
}
