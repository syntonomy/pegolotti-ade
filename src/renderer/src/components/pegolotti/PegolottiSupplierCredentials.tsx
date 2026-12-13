import { useCallback, useEffect, useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import type { PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import type { PegolottiSupplierCredentialStatus } from '../../../../shared/pegolotti-supplier-credentials'

export function usePegolottiSupplierCredentialStatus(supplierId: PegolottiLiveSupplierId | null): {
  status: PegolottiSupplierCredentialStatus | null
  setStatus: (status: PegolottiSupplierCredentialStatus) => void
  refresh: () => Promise<void>
} {
  const api = window.api?.pegolotti?.supplierCredentials
  const [status, setStatus] = useState<PegolottiSupplierCredentialStatus | null>(null)
  const refresh = useCallback(async () => {
    if (api && supplierId) {
      setStatus(await api.status(supplierId))
    }
  }, [api, supplierId])
  useEffect(() => {
    let current = true
    if (!api || !supplierId) {
      return
    }
    const read = (): void => {
      void api.status(supplierId).then(
        (next) => current && setStatus(next),
        () => current && setStatus(null)
      )
    }
    read()
    // A sign-in remembered from the portal window or a consent answer changes this status.
    const stop = api.onChange(read)
    return () => {
      current = false
      stop()
    }
  }, [api, supplierId])
  return { status, setStatus, refresh }
}

// Kept outside the component: the React compiler bails out on try/finally inside it.
async function settleCredentialAction(
  action: () => Promise<void>,
  onError: () => void,
  onSettled: () => void
): Promise<void> {
  try {
    await action()
  } catch {
    onError()
  } finally {
    onSettled()
  }
}

export function PegolottiSupplierCredentials({
  supplierId,
  supplierName,
  status,
  onStatusChange,
  onRefresh
}: {
  supplierId: PegolottiLiveSupplierId
  supplierName: string
  status: PegolottiSupplierCredentialStatus | null
  onStatusChange: (status: PegolottiSupplierCredentialStatus) => void
  onRefresh: () => Promise<void>
}): React.JSX.Element | null {
  const t = useTranslate()
  const api = window.api?.pegolotti?.supplierCredentials
  const id = useId()
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [consent, setConsent] = useState(false)
  const [manual, setManual] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!api || !status) {
    return null
  }
  const credentials = api

  async function run(action: () => Promise<void>, failure: string): Promise<void> {
    setBusy(true)
    setError(null)
    await settleCredentialAction(
      action,
      () => setError(failure),
      () => {
        setPassword('')
        setBusy(false)
      }
    )
  }

  const heading = (
    <h3 className="font-semibold">
      {t('pegolotti.supplierCredentials.title', 'Automatic reconnection')}
    </h3>
  )

  if (status.vault !== 'available') {
    return (
      <section className="space-y-2">
        {heading}
        <p className="text-sm text-muted-foreground">
          {t(
            'pegolotti.supplierCredentials.vaultUnavailable',
            "This computer's secure system vault is not available: Pegolotti will not remember your credentials."
          )}
        </p>
      </section>
    )
  }

  return (
    <section className="space-y-3">
      {heading}
      {status.saved && status.refused && (
        <p className="text-sm text-muted-foreground">
          {t(
            'pegolotti.supplierCredentials.refused',
            'The portal refused this password, so Pegolotti will not use it again. Forget these credentials, then save the new ones.'
          )}
        </p>
      )}
      {status.saved ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm">
            {t('pegolotti.supplierCredentials.saved', 'Credentials saved for {{identifier}}', {
              identifier: status.identifier ?? ''
            })}
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() =>
              void run(
                async () => onStatusChange(await credentials.forget(supplierId)),
                t(
                  'pegolotti.supplierCredentials.forgetFailed',
                  'Pegolotti could not forget these credentials.'
                )
              )
            }
          >
            {t('pegolotti.supplierCredentials.forget', 'Forget')}
          </Button>
        </div>
      ) : !manual ? (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">
            {status.consent
              ? t(
                  'pegolotti.supplierCredentials.willRemember',
                  'They will be remembered the next time you sign in in the portal.'
                )
              : t(
                  'pegolotti.supplierCredentials.consentOff',
                  'Automatic reconnection is off for this profile.'
                )}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {!status.consent && (
              <Button
                type="button"
                size="sm"
                disabled={busy}
                onClick={() =>
                  void run(
                    async () => {
                      await credentials.setConsent(true)
                      await onRefresh()
                    },
                    t(
                      'pegolotti.supplierCredentials.consentFailed',
                      'Pegolotti could not turn on automatic reconnection.'
                    )
                  )
                }
              >
                {t('pegolotti.supplierCredentials.turnOn', 'Turn on automatic reconnection')}
              </Button>
            )}
            <Button
              type="button"
              size="inlineText"
              variant="link-muted"
              disabled={busy}
              onClick={() => setManual(true)}
            >
              {t('pegolotti.supplierCredentials.manualEntry', 'Enter manually')}
            </Button>
          </div>
        </div>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault()
            const submitted = { identifier: identifier.trim(), password }
            void run(
              async () => {
                onStatusChange(
                  await credentials.save({
                    supplierId,
                    ...submitted,
                    grantConsent: !status.consent && consent
                  })
                )
                setIdentifier('')
              },
              t(
                'pegolotti.supplierCredentials.saveFailed',
                'Pegolotti could not save these credentials.'
              )
            )
          }}
        >
          <p className="text-sm text-muted-foreground">
            {t(
              'pegolotti.supplierCredentials.description',
              'When the {{supplier}} session expires, Pegolotti signs you back in on this computer with these credentials. They are sealed by the system vault and never shared with assistants.',
              { supplier: supplierName }
            )}
          </p>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-identifier`}>
              {t('pegolotti.supplierCredentials.identifier', 'Portal identifier')}
            </Label>
            <Input
              id={`${id}-identifier`}
              autoComplete="off"
              spellCheck={false}
              maxLength={320}
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-password`}>
              {t('pegolotti.supplierCredentials.password', 'Password')}
            </Label>
            <Input
              id={`${id}-password`}
              type="password"
              autoComplete="new-password"
              spellCheck={false}
              maxLength={1024}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>
          {!status.consent && (
            <div className="flex items-start gap-2">
              <Checkbox
                id={`${id}-consent`}
                className="mt-0.5"
                checked={consent}
                onCheckedChange={(checked) => setConsent(checked === true)}
              />
              <Label htmlFor={`${id}-consent`}>
                {t(
                  'pegolotti.supplierCredentials.consent',
                  'Allow Pegolotti to sign you back in to your suppliers automatically on this computer (applies to the whole profile)'
                )}
              </Label>
            </div>
          )}
          <Button
            type="submit"
            size="sm"
            disabled={busy || !identifier.trim() || !password || (!status.consent && !consent)}
          >
            {t('pegolotti.supplierCredentials.save', 'Save credentials')}
          </Button>
        </form>
      )}
      {status.consent && (
        <Button
          type="button"
          size="inlineText"
          variant="link-muted"
          disabled={busy}
          onClick={() =>
            void run(
              async () => {
                await credentials.withdrawConsent()
                setConsent(false)
                await onRefresh()
              },
              t(
                'pegolotti.supplierCredentials.withdrawFailed',
                'Pegolotti could not turn off automatic reconnection.'
              )
            )
          }
        >
          {t('pegolotti.supplierCredentials.withdraw', 'Turn off automatic reconnection')}
        </Button>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </section>
  )
}
