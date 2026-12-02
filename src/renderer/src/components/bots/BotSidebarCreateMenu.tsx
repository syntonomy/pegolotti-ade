import { Bot as BotIcon, Download, LayoutTemplate, Link2, Plus, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import type { NewBotPresentation } from './NewBotDialog'
import { openBotShareLink } from './sharing/bot-share-receive-open'
import { openBotTemplates } from './templates/bot-templates-open'

const BOT_MENU_ROW = 'flex min-h-5 items-center gap-2'

export function BotSidebarCreateMenu({
  presentation,
  open,
  onOpenChange,
  canCreateGroup,
  onNewBot,
  onNewGroup,
  onImport
}: {
  presentation?: NewBotPresentation
  open: boolean
  onOpenChange: (open: boolean) => void
  canCreateGroup: boolean
  onNewBot: () => void
  onNewGroup: () => void
  onImport: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const simple = presentation === 'pegolotti-simple'
  const newBotLabel = presentation ? 'Créer un assistant' : t('bots.section.newBot', 'New bot')
  const newLabel = presentation
    ? 'Créer un assistant ou un groupe'
    : t('bots.section.new', 'New bot or group')
  return simple ? (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      aria-label={newBotLabel}
      title={newBotLabel}
      onClick={onNewBot}
    >
      <Plus className="size-3" />
    </Button>
  ) : (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="shrink-0"
              aria-label={newLabel}
            >
              <Plus className="size-3" />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={6}>
          {newLabel}
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent side="bottom" align="start" sideOffset={6}>
        {/* New bot opens its dialog on click or Enter; hover or › shows the other ways to add one. */}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger
            onClick={(event) => {
              event.preventDefault()
              onNewBot()
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onNewBot()
              }
            }}
          >
            <span className={BOT_MENU_ROW}>
              <BotIcon className="size-3.5" />
              {newBotLabel}
            </span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuItem onSelect={onNewBot}>
              <span className={BOT_MENU_ROW}>
                <Plus className="size-3.5" />
                {t('bots.section.startFromScratch', 'Start from scratch')}
              </span>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => openBotTemplates()}>
              <span className={BOT_MENU_ROW}>
                <LayoutTemplate className="size-3.5" />
                {t('bots.templates.browse', 'Browse templates')}
              </span>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => openBotShareLink(null)}>
              <span className={BOT_MENU_ROW}>
                <Link2 className="size-3.5" />
                {t('bots.share.receive.fromLinkMenu', 'From a link…')}
              </span>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onImport}>
              <span className={BOT_MENU_ROW}>
                <Download className="size-3.5" />
                {t('bots.import.menu', 'Import from another app…')}
              </span>
            </DropdownMenuItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {/* A group needs two bots to talk to each other. */}
        <DropdownMenuItem disabled={!canCreateGroup} onSelect={onNewGroup}>
          <span className={BOT_MENU_ROW}>
            <Users className="size-3.5" />
            {t('bots.groups.newGroup', 'New group')}
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
