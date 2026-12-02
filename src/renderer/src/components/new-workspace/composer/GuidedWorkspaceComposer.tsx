import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useAppStore } from '@/store'
import {
  getScreenSubmitModifierLabel,
  isScreenSubmitShortcut
} from '@/lib/keyboard/screen-submit-shortcut'
import { activateAndRevealFolderWorkspace } from '@/lib/workspace/activation/worktree-activation'
import { NewWorkspaceComposerFooter } from './NewWorkspaceComposerFooter'
import type { NewWorkspaceComposerCardProps } from './new-workspace-composer-card-props'
import {
  PEGOLOTTI_MISSION_OBJECTIVE_MAX,
  PEGOLOTTI_MISSION_TITLE_MAX
} from '../../../../../shared/pegolotti-missions'

export function GuidedWorkspaceComposer({
  initialName = '',
  onClose,
  isSubmissionCancelled
}: {
  initialName?: string
  onClose: () => void
  isSubmissionCancelled: () => boolean
}): React.JSX.Element {
  const [title, setTitle] = useState(initialName)
  const [objective, setObjective] = useState('')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<NewWorkspaceComposerCardProps['createError']>(null)
  const submitting = useRef(false)
  const create = async (): Promise<void> => {
    const api = window.api.pegolotti
    if (!api || !title.trim() || submitting.current) {
      return
    }
    submitting.current = true
    setCreating(true)
    setCreateError(null)
    try {
      const { id } = await api.createMission({ title: title.trim(), objective })
      await useAppStore
        .getState()
        .fetchFolderWorkspaces({ runtimeEnvironmentId: null })
        .catch(() => {})
      if (!isSubmissionCancelled()) {
        if (
          !activateAndRevealFolderWorkspace(id, {
            providesInitialSurface: true,
            showWorkspaceList: true
          })
        ) {
          toast.info('Mission créée. Retrouvez-la dans la liste.')
        }
        onClose()
      }
    } catch {
      if (!isSubmissionCancelled()) {
        const message = 'La mission n’a pas pu être créée. Réessayez.'
        setCreateError({ title: 'Création de la mission', message })
      }
    } finally {
      submitting.current = false
      if (!isSubmissionCancelled()) {
        setCreating(false)
      }
    }
  }

  return (
    <>
      <DialogHeader className="gap-1">
        <DialogTitle className="text-base font-semibold">Créer une mission</DialogTitle>
        <DialogDescription className="sr-only">
          Donnez un nom et, si utile, un objectif à la mission.
        </DialogDescription>
      </DialogHeader>
      <form
        className="flex min-h-0 flex-col gap-3 overflow-y-auto px-2"
        onSubmit={(event) => {
          event.preventDefault()
          void create()
        }}
        onKeyDown={(event) => {
          if (isScreenSubmitShortcut(event)) {
            event.preventDefault()
            void create()
          }
        }}
      >
        <div className="min-w-0 space-y-1">
          <Label htmlFor="workspace-mission-name" className="text-xs text-muted-foreground">
            Nom de la mission
          </Label>
          <Input
            id="workspace-mission-name"
            data-workspace-name-input="true"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            required
            maxLength={PEGOLOTTI_MISSION_TITLE_MAX}
            disabled={creating}
          />
        </div>
        <div className="min-w-0 space-y-1">
          <Label htmlFor="workspace-mission-objective" className="text-xs text-muted-foreground">
            Objectif (facultatif)
          </Label>
          <Textarea
            id="workspace-mission-objective"
            value={objective}
            onChange={(event) => setObjective(event.target.value)}
            maxLength={PEGOLOTTI_MISSION_OBJECTIVE_MAX}
            disabled={creating}
          />
        </div>
        <NewWorkspaceComposerFooter
          createError={createError}
          onCreate={create}
          createDisabled={creating || !title.trim()}
          creating={creating}
          primaryActionLabel="Créer la mission"
          submitShortcutModifierLabel={getScreenSubmitModifierLabel()}
          submitWithForm
        />
      </form>
    </>
  )
}
