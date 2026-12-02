import { useEffect, useState } from 'react'
import { FolderOpen, MessageSquare } from 'lucide-react'
import { toast } from 'sonner'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import type { PegolottiMission } from '../../../../../../shared/pegolotti-missions'

export function PegolottiMissionMenuItems({
  folderWorkspaceId,
  open,
  disabled
}: {
  folderWorkspaceId: string | null
  open: boolean
  disabled: boolean
}): React.JSX.Element | null {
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
        <MessageSquare className="size-3.5" /> En parler à l’assistant
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={disabled}
        onSelect={() =>
          void api
            .openMissionFolder(mission.id)
            .catch(() => toast.error('Le dossier de la mission n’a pas pu être ouvert.'))
        }
      >
        <FolderOpen className="size-3.5" /> Ouvrir le dossier de la mission
      </DropdownMenuItem>
    </>
  )
}
