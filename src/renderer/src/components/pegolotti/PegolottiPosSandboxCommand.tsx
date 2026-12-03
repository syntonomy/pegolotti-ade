import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useRef, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import {
  posSandboxCommandRequest,
  type PegolottiPosSandboxApi,
  type PegolottiPosSandboxCommandRequest,
  type PegolottiPosSandboxSnapshot
} from '../../../../shared/pegolotti-pos-sandbox'
import {
  PosSandboxCommandFields,
  requestedCommand,
  type PosSandboxTarget
} from './PegolottiPosSandboxFields'
import { useTranslate } from '@/i18n/use-translate'

const actionTitle: Record<PosSandboxTarget['kind'], string> = {
  'create-ticket': 'Créer un ticket simulé',
  pay: 'Enregistrer un paiement simulé',
  void: 'Annuler le ticket simulé',
  refund: 'Rembourser une ligne simulée',
  'move-cash': 'Enregistrer un mouvement d’espèces simulé',
  close: 'Clôturer la caisse simulée'
}

export function PegolottiPosSandboxCommand({
  target,
  profileId,
  revision,
  apply,
  close,
  onApplied,
  reload
}: {
  target: PosSandboxTarget
  profileId: string
  revision: number
  apply: PegolottiPosSandboxApi['apply']
  close(): void
  onApplied(snapshot: PegolottiPosSandboxSnapshot): void
  reload(): void
}) {
  const t = useTranslate()
  const [lineCount, setLineCount] = useState(1)
  const [busy, setBusy] = useState(false)
  const [uncertain, setUncertain] = useState<PegolottiPosSandboxCommandRequest | null>(null)
  const [refusal, setRefusal] = useState<{ message: string; reload: boolean } | null>(null)
  const inFlight = useRef(false)
  const title = actionTitle[target.kind]

  async function send(request: PegolottiPosSandboxCommandRequest): Promise<void> {
    if (inFlight.current) {
      return
    }
    inFlight.current = true
    setBusy(true)
    setRefusal(null)
    await finishPegolottiAction(
      async () => {
        try {
          const result = await apply(request)
          setUncertain(null)
          if (result.status === 'applied') {
            onApplied(result.snapshot)
          } else {
            setRefusal({ message: result.message, reload: result.reason !== 'invalid' })
          }
        } catch {
          setUncertain(request)
        }
      },
      () => {
        inFlight.current = false
        setBusy(false)
      }
    )
  }

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    if (uncertain || refusal?.reload) {
      return
    }
    const command = requestedCommand(new FormData(event.currentTarget), target, lineCount)
    const request = posSandboxCommandRequest.safeParse({
      profileId,
      revision,
      commandId: createNonSecureContextUuid(),
      command
    })
    if (request.success) {
      void send(request.data)
    } else {
      setRefusal({
        message: t(
          'pegolotti.desktop.d9f8ea097ade',
          'Check quantities, amounts in euros and VAT rate.'
        ),
        reload: false
      })
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy && !uncertain) {
          close()
        }
      }}
    >
      <DialogContent busy={busy} scrollable showCloseButton={!uncertain}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {'ticket' in target
              ? t('pegolotti.desktop.b5eec6e84704', '{{value0}} · Sandbox', {
                  value0: target.ticket.number
                })
              : t(
                  'pegolotti.desktop.8eaeca27f21a',
                  'Operations remain in the local sandbox checkout.'
                )}
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={submit}>
          <fieldset
            className="space-y-3"
            disabled={busy || Boolean(uncertain) || Boolean(refusal?.reload)}
          >
            <PosSandboxCommandFields
              target={target}
              lineCount={lineCount}
              onLineCount={setLineCount}
              locked={busy || Boolean(uncertain) || Boolean(refusal?.reload)}
            />
          </fieldset>
          {uncertain && (
            <p role="alert" className="text-sm text-destructive">
              {t(
                'pegolotti.desktop.ff181dfd308c',
                'The response is unavailable. Try the same operation again or reread checkout before entering new data.'
              )}
            </p>
          )}
          {refusal && (
            <p role="alert" className="text-sm text-destructive">
              {refusal.message}
            </p>
          )}
          <DialogFooter>
            {uncertain || refusal?.reload ? (
              <Button
                type="button"
                variant={uncertain ? 'outline' : 'default'}
                onClick={reload}
                disabled={busy}
              >
                {t('pegolotti.desktop.90f22802b1df', 'Reread checkout')}
              </Button>
            ) : (
              <Button type="button" variant="ghost" onClick={close} disabled={busy}>
                {t('pegolotti.desktop.235922beb910', 'Cancel')}
              </Button>
            )}
            {uncertain && (
              <Button type="button" disabled={busy} onClick={() => void send(uncertain)}>
                {t('pegolotti.desktop.6e4cb330abb0', 'Retry the same operation')}
              </Button>
            )}
            {!uncertain && !refusal?.reload && (
              <Button type="submit" disabled={busy}>
                {title}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
