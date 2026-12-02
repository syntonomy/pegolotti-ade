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

export function PegolottiRestaurantMenuImport({
  api,
  profileId,
  initialUrl
}: {
  api: Pick<PegolottiRestaurantMenuApi, 'startImport' | 'openSource'>
  profileId: string
  initialUrl?: string
}) {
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
    try {
      await api.openSource({ profileId, url: setup.url })
    } catch {
      if (isCurrent()) {
        setError({ message: 'Le portail n’a pas pu s’ouvrir. Réessaie.' })
      }
    } finally {
      pending.current = false
      if (mounted.current) {
        setBusy(undefined)
      }
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (pending.current || !isCurrent() || !url.trim()) {
      return
    }
    pending.current = true
    setBusy('import')
    setError(undefined)
    try {
      const result = await api.startImport({ profileId, url: url.trim() })
      if (!isCurrent()) {
        return
      }
      if (result.status === 'invalid-link') {
        setSetup(undefined)
        setError({
          message: 'Copie le lien de la page du restaurant sur Uber Eats ou Deliveroo.',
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
          toast.info('La carte déjà importée a été conservée.')
        }
        return
      }
      const { bot } = result
      if (
        bot.pegolottiManagedRole !== 'recipes' ||
        bot.hostId !== LOCAL_EXECUTION_HOST_ID ||
        !bot.chatSessionId
      ) {
        throw new Error('Conversation indisponible')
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
          message: 'La carte n’a pas pu être importée. Réessaie.'
        })
      }
    } finally {
      pending.current = false
      if (mounted.current) {
        setBusy(undefined)
      }
    }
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
          <Download aria-hidden="true" /> {initialUrl ? 'Réimporter' : 'Importer une carte'}
        </Button>
      </DialogTrigger>
      <DialogContent busy={Boolean(busy)} scrollable phoneSheet className="sm:max-w-xl">
        <DialogHeader className="pr-6">
          <DialogTitle>Importer une carte</DialogTitle>
          <DialogDescription>
            Colle le lien du restaurant sur Uber Eats ou Deliveroo.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(event) => void submit(event)}
          aria-busy={Boolean(busy)}
          className="space-y-4"
        >
          <div className="space-y-1.5">
            <Label htmlFor={fieldId}>Lien du restaurant</Label>
            <Input
              id={fieldId}
              type="url"
              required
              maxLength={2048}
              disabled={Boolean(busy)}
              placeholder="https://…"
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
                Ouvrir le portail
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
              Annuler
            </Button>
            <Button type="submit" disabled={Boolean(busy) || !url.trim()}>
              {busy === 'import' && <LoadingSpinner />}
              {busy === 'import' ? 'Importation…' : 'Importer'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
