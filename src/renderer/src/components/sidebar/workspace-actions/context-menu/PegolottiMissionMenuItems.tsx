import { useEffect, useState } from 'react'
import { FolderOpen, MessageSquare } from 'lucide-react'
import { toast } from 'sonner'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import type { PegolottiMission } from '../../../../../../shared/pegolotti-missions'
import { useTranslate } from '@/i18n/use-translate'

export function PegolottiMissionMenuItems({
  folderWorkspaceId,
  open,
  disabled
}: {
  folderWorkspaceId: string | null
  open: boolean
  disabled: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const api = window.api?.pegolotti
  const [mission, setMission] = useState<PegolottiMission | null>(null)
  useEffect(() => {
    if (!open || !api || !folderWorkspaceId) {
      return
    }
    let active = true
    void api
      .listMissions()
      .then((entries) => {
        if (active) {
          setMission(entries.find(({ id }) => id === folderWorkspaceId) ?? null)
        }
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [api, folderWorkspaceId, open])

  if (!api || !mission || mission.id !== folderWorkspaceId) {
    return null
  }
  return (
    <>
      <DropdownMenuItem
        disabled={disabled}
        onSelect={() =>
          requestPegolottiNavigation({
            destination: 'assistant',
            draft: [`Aide-moi à avancer sur ma mission « ${mission.title} ».`, mission.objective]
              .filter(Boolean)
              .join('\n\n')
          })
        }
      >
        <MessageSquare className="size-3.5" />{' '}
        {t('pegolotti.workspaces.d2d7c4ff70ab', 'Discuss with the assistant')}
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={disabled}
        onSelect={() =>
          void api
            .openMissionFolder(mission.id)
            .catch(() =>
              toast.error(
                t('pegolotti.workspaces.27631cd521c7', 'The task folder could not be opened.')
              )
            )
        }
      >
        <FolderOpen className="size-3.5" />{' '}
        {t('pegolotti.workspaces.722e700398c9', 'Open task folder')}
      </DropdownMenuItem>
    </>
  )
}
