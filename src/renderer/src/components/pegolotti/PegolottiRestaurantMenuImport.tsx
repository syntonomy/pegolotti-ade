import {
  finishPegolottiAction,
  failPegolottiAction
} from '@/components/pegolotti/pegolotti-action-lifecycle'
import { Download, ExternalLink } from 'lucide-react'
import { useId, useRef, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useMountedRef } from '@/hooks/useMountedRef'
import { openPegolottiConversation } from '@/lib/agent-session/open/open-pegolotti-conversation'
import { useAppStore } from '@/store'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { PegolottiRestaurantMenuApi } from '../../../../shared/pegolotti-restaurant-menu'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { useTranslate } from '@/i18n/use-translate'

export function PegolottiRestaurantMenuImport({
  api,
  profileId,
  initialUrl
}: {
  api: Pick<PegolottiRestaurantMenuApi, 'startImport' | 'openSource'>
  profileId: string
  initialUrl?: string
}) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [url, setUrl] = useState(initialUrl ?? '')
  const [busy, setBusy] = useState<'import' | 'portal'>()
  const [setup, setSetup] = useState<{ url: string; message: string }>()
  const [error, setError] = useState<{ message: string; invalidLink?: true }>()
  const pending = useRef(false)
  const mounted = useMountedRef()
  const fieldId = useId()

  const isCurrent = () => {
    const state = useAppStore.getState()
    return mounted.current && !state.orcaProfileSwitching && state.activeOrcaProfileId === profileId
  }

  function resetForm(): void {
    setUrl(initialUrl ?? '')
    setError(undefined)
    setSetup(undefined)
  }

  function changeOpen(next: boolean): void {
    if (pending.current) {
      return
    }
    setOpen(next)
    if (!next) {
      resetForm()
    }
  }

  async function openSetupPortal(): Promise<void> {
    if (pending.current || !setup || !isCurrent()) {
      return
    }
    pending.current = true
    setBusy('portal')
    setError(undefined)
    await finishPegolottiAction(
      async () => {
        try {
          await api.openSource({ profileId, url: setup.url })
        } catch {
          if (isCurrent()) {
            setError({
              message: t(
                'pegolotti.menu.a83e27a9a4e8',
                'The portal could not be opened. Try again.'
              )
            })
          }
        }
      },
      () => {
        pending.current = false
        if (mounted.current) {
          setBusy(undefined)
        }
      }
    )
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (pending.current || !isCurrent() || !url.trim()) {
      return
    }
    pending.current = true
    setBusy('import')
    setError(undefined)
    return await finishPegolottiAction(
      async () => {
        try {
          const result = await api.startImport({ profileId, url: url.trim() })
          if (!isCurrent()) {
            return
          }
          if (result.status === 'invalid-link') {
            setSetup(undefined)
            setError({
              message: t(
                'pegolotti.menu.1151d900f2c9',
                "Copy the restaurant's Uber Eats or Deliveroo page link."
              ),
              invalidLink: true
            })
            return
          }
          if (result.status === 'setup-required') {
            setSetup({ url: result.url, message: result.message })
            return
          }
          if (result.status === 'unavailable') {
            setError({ message: result.message })
            return
          }
          if (result.status === 'imported') {
            setOpen(false)
            resetForm()
            if (result.kept) {
              toast.info(
                t('pegolotti.menu.ff7a7746c654', 'The previously imported menu was preserved.')
              )
            }
            return
          }
          const { bot } = result
          if (
            bot.pegolottiManagedRole !== 'recipes' ||
            bot.hostId !== LOCAL_EXECUTION_HOST_ID ||
            !bot.chatSessionId
          ) {
            failPegolottiAction('Conversation indisponible')
          }
          setOpen(false)
          resetForm()
          await openPegolottiConversation({
            profileId,
            sessionId: bot.chatSessionId,
            worktreeId: folderWorkspaceKey(bot.folderWorkspaceId),
            displayName: 'Agent Recettes',
            surface: 'recipes',
            target: { kind: 'local' }
          })
        } catch {
          if (isCurrent()) {
            setError({
              message: t(
                'pegolotti.menu.0ceb268978b8',
                'The menu could not be imported. Try again.'
              )
            })
          }
        }
      },
      () => {
        pending.current = false
        if (mounted.current) {
          setBusy(undefined)
        }
      }
    )
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant={initialUrl ? 'outline' : 'default'}
          size={initialUrl ? 'sm' : 'default'}
          disabled={Boolean(busy)}
        >
          <Download aria-hidden="true" />{' '}
          {initialUrl
            ? t('pegolotti.menu.fd439378afcc', 'Re-import')
            : t('pegolotti.menu.a1aa3befdfe2', 'Import a menu')}
        </Button>
      </DialogTrigger>
      <DialogContent busy={Boolean(busy)} scrollable phoneSheet className="sm:max-w-xl">
        <DialogHeader className="pr-6">
          <DialogTitle>{t('pegolotti.menu.a1aa3befdfe2', 'Import a menu')}</DialogTitle>
          <DialogDescription>
            {t(
              'pegolotti.menu.8309011749d5',
              "Paste the restaurant's Uber Eats or Deliveroo link."
            )}
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(event) => void submit(event)}
          aria-busy={Boolean(busy)}
          className="space-y-4"
        >
          <div className="space-y-1.5">
            <Label htmlFor={fieldId}>{t('pegolotti.menu.592a7a7f804d', 'Restaurant link')}</Label>
            <Input
              id={fieldId}
              type="url"
              required
              maxLength={2048}
              disabled={Boolean(busy)}
              placeholder={t('pegolotti.menu.04de8f78d650', 'https://…')}
              value={url}
              aria-invalid={error?.invalidLink}
              aria-describedby={error ? `${fieldId}-error` : undefined}
              onChange={(event) => {
                setUrl(event.target.value)
                setError(undefined)
                setSetup(undefined)
              }}
            />
          </div>
          {setup && (
            <div className="flex flex-wrap items-center gap-3 rounded-md border border-border p-3">
              <p role="status" className="min-w-44 flex-1 text-sm text-muted-foreground">
                {setup.message}
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={Boolean(busy)}
                onClick={() => void openSetupPortal()}
              >
                {busy === 'portal' ? <LoadingSpinner /> : <ExternalLink aria-hidden="true" />}
                {t('pegolotti.menu.2b5729289513', 'Open portal')}
              </Button>
            </div>
          )}
          {error && (
            <p id={`${fieldId}-error`} className="text-sm text-destructive" role="alert">
              {error.message}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              disabled={Boolean(busy)}
              onClick={() => changeOpen(false)}
            >
              {t('pegolotti.menu.07b0e7edd450', 'Cancel')}
            </Button>
            <Button type="submit" disabled={Boolean(busy) || !url.trim()}>
              {busy === 'import' && <LoadingSpinner />}
              {busy === 'import'
                ? t('pegolotti.menu.0d2be0c09fd8', 'Importing…')
                : t('pegolotti.menu.52fdd62de63c', 'Import')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
