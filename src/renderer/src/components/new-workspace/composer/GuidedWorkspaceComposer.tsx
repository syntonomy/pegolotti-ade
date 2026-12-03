import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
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
import { useTranslate } from '@/i18n/use-translate'

export function GuidedWorkspaceComposer({
  initialName = '',
  onClose,
  isSubmissionCancelled
}: {
  initialName?: string
  onClose: () => void
  isSubmissionCancelled: () => boolean
}): React.JSX.Element {
  const t = useTranslate()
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
    await finishPegolottiAction(
      async () => {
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
              toast.info(
                t('pegolotti.workspaces.020d977322b4', 'Task created. Find it in the list.')
              )
            }
            onClose()
          }
        } catch {
          if (!isSubmissionCancelled()) {
            const message = 'La mission n’a pas pu être créée. Réessayez.'
            setCreateError({
              title: t('pegolotti.workspaces.dbeaef85d959', 'Task creation'),
              message
            })
          }
        }
      },
      () => {
        submitting.current = false
        if (!isSubmissionCancelled()) {
          setCreating(false)
        }
      }
    )
  }

  return (
    <>
      <DialogHeader className="gap-1">
        <DialogTitle>{t('pegolotti.workspaces.d8bacd00a044', 'Create a task')}</DialogTitle>
        <DialogDescription className="sr-only">
          {t('pegolotti.workspaces.06335f64b32b', 'Give the task a name and, if useful, a goal.')}
        </DialogDescription>
      </DialogHeader>
      <form
        className="scrollbar-sleek flex min-h-0 flex-col gap-3 overflow-y-auto px-2"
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
            {t('pegolotti.workspaces.41ba0ea475f0', 'Task name')}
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
            {t('pegolotti.workspaces.191bcbf99213', 'Goal (optional)')}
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
