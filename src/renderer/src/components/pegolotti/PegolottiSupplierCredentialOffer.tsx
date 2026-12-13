import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import type { PegolottiSupplierCredentialOffer as Offer } from '../../../../shared/pegolotti-supplier-credentials'
import { finishPegolottiAction } from './pegolotti-action-lifecycle'

/** Asks once per profile whether sign-ins typed in supplier portals may be remembered. */
export function PegolottiSupplierCredentialOffer(): React.JSX.Element | null {
  const t = useTranslate()
  const api = window.api?.pegolotti?.supplierCredentials
  const [offer, setOffer] = useState<Offer | null>(null)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!api) {
      return
    }
    let active = true
    const read = (): void => {
      void api.offer().then(
        (next) => active && setOffer(next),
        () => active && setOffer(null)
      )
    }
    read()
    const stop = api.onChange(read)
    return () => {
      active = false
      stop()
    }
  }, [api])
  if (!api || !offer || offer.captureId === dismissed) {
    return null
  }
  const current = offer
  const credentials = api

  async function answer(grant: boolean | null): Promise<void> {
    setBusy(true)
    setFailed(false)
    await finishPegolottiAction(
      async () => {
        try {
          await credentials.answerOffer({ captureId: current.captureId, grant })
          setDismissed(current.captureId)
        } catch {
          setFailed(true)
        }
      },
      () => setBusy(false)
    )
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) {
          setDismissed(current.captureId)
          void credentials
            .answerOffer({ captureId: current.captureId, grant: null })
            .catch(() => {})
        }
      }}
    >
      <DialogContent surface="security" busy={busy}>
        <DialogHeader>
          <DialogTitle>
            {t('pegolotti.supplierCredentials.offer.title', 'Remember your supplier credentials?')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'pegolotti.supplierCredentials.offer.description',
              "Pegolotti can keep the credentials you type in supplier portals in this computer's keychain and sign you back in automatically. This choice applies to every supplier in this profile. Assistants never have access to them."
            )}
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm">
          {t(
            'pegolotti.supplierCredentials.offer.account',
            'Account: {{identifier}} ({{supplier}})',
            {
              identifier: current.identifier,
              supplier: current.supplierName
            }
          )}
        </p>
        {failed && (
          <p role="alert" className="text-sm text-destructive">
            {t(
              'pegolotti.supplierCredentials.offer.failed',
              'This choice could not be saved. Try again.'
            )}
          </p>
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => void answer(false)}
          >
            {t('pegolotti.supplierCredentials.offer.decline', 'No thanks')}
          </Button>
          <Button type="button" disabled={busy} onClick={() => void answer(true)}>
            {t(
              'pegolotti.supplierCredentials.offer.accept',
              'Remember and sign me back in automatically'
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
