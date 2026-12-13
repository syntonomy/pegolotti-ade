import { Check, KeyRound, RefreshCw } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { cn } from '@/lib/class-names'
import type { PegolottiConnectionStatus } from '../../../../shared/pegolotti'
import type { PegolottiSupplierPortalBusy } from '../../../../shared/pegolotti-supplier-collection-activity'
import type { SupplierAction } from './PegolottiSupplierCard'
import { supplierPortalBusyLabel, supplierPortalBusyProgress } from './pegolotti-portal-busy-copy'

import { useTranslate } from '@/i18n/use-translate'

export function PegolottiSupplierConnection({
  supplierName,
  status,
  error,
  actionError,
  portalBusy,
  hasCollected,
  firstRunInProgress,
  pending,
  focusRequested,
  inHeader = false,
  onConnect,
  onCheckConnection,
  onViewCatalogue,
  onViewImports,
  onRememberCredentials
}: {
  supplierName: string
  status: PegolottiConnectionStatus
  error: string | null | undefined
  actionError?: string
  portalBusy?: PegolottiSupplierPortalBusy
  hasCollected: boolean
  firstRunInProgress: boolean
  pending: SupplierAction | undefined
  focusRequested?: boolean
  inHeader?: boolean
  onConnect: () => void
  onCheckConnection: () => void
  onViewCatalogue?: () => void
  onViewImports?: () => void
  onRememberCredentials?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const connectionLabels: Record<PegolottiConnectionStatus, { title: string; detail: string }> = {
    needs_login: {
      title: t('pegolotti.suppliers.336468a1417c', 'Sign-in required'),
      detail: 'Identifiez-vous sur le portail du fournisseur.'
    },
    awaiting_login: {
      title: t('pegolotti.suppliers.966f39918f79', 'Signing in to the portal'),
      detail: t(
        'pegolotti.suppliers.awaitingLoginDetail',
        'Sign in in the supplier window. Pegolotti closes it and checks the session once you have signed in; if you were already signed in, close it yourself.'
      )
    },
    checking: {
      title: t('pegolotti.suppliers.7578ead5f001', 'Verification in progress'),
      detail: 'Pegolotti vérifie la session du portail.'
    },
    connected: {
      title: t('pegolotti.suppliers.bfce1f056f79', 'Verified session'),
      detail: ''
    },
    failed: {
      title: t('pegolotti.suppliers.978206d98a47', 'Sign-in to verify'),
      detail: 'Rouvrez le portail fournisseur ou réessayez de vérifier la connexion.'
    }
  }
  const connected = status === 'connected'
  const awaiting = status === 'awaiting_login'
  const opening = pending === 'connect'
  const checking = !firstRunInProgress && (status === 'checking' || pending === 'checkConnection')
  const busy = opening || checking || firstRunInProgress || Boolean(portalBusy)
  const disabled = Boolean(pending) || busy
  const connect = useRef<HTMLButtonElement>(null)
  const verify = useRef<HTMLButtonElement>(null)
  const focused = useRef(false)
  useEffect(() => {
    if (!focusRequested || disabled || focused.current) {
      return
    }
    const action = awaiting || status === 'failed' ? verify.current : connect.current
    if (action) {
      focused.current = true
      action.focus({ preventScroll: true })
      action.scrollIntoView?.({ block: 'nearest' })
    }
  }, [awaiting, disabled, focusRequested, status])
  const { title, detail } = portalBusy
    ? {
        title: supplierPortalBusyLabel(portalBusy.kind),
        detail: 'Pegolotti utilise cette session. Le portail sera accessible à la fin de l’action.'
      }
    : firstRunInProgress
      ? {
          title: t('pegolotti.suppliers.bdd858493bea', 'First collection in progress'),
          detail: 'Pegolotti lit les données disponibles sur le portail.'
        }
      : opening
        ? {
            title: t('pegolotti.suppliers.8434c5d8fffd', 'Opening portal'),
            detail: `La fenêtre ${supplierName} s’ouvre.`
          }
        : connected && inHeader
          ? {
              title: t('pegolotti.suppliers.b6249e55f7aa', 'Connected'),
              detail: ''
            }
          : connectionLabels[checking ? 'checking' : status]
  const progress = !inHeader && portalBusy && supplierPortalBusyProgress(portalBusy)
  const importing =
    firstRunInProgress ||
    (portalBusy && portalBusy.kind !== 'cart' && portalBusy.kind !== 'connection')

  return (
    <div
      className={cn(
        'flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2',
        !inHeader && 'justify-between rounded-md border px-3 py-2.5',
        !inHeader &&
          (connected && !busy
            ? 'border-status-success-border bg-status-success-background'
            : 'border-border bg-muted/35')
      )}
    >
      <div className="min-w-0 space-y-1" role="status">
        <Badge
          variant={busy ? 'secondary' : status === 'failed' ? 'warning' : 'outline'}
          className={cn(
            connected && !busy && 'text-status-success',
            connected && !busy && !inHeader && 'border-transparent'
          )}
        >
          {busy && <LoadingSpinner />}
          {connected && !busy && <Check aria-hidden="true" className="text-status-success" />}
          {title}
        </Badge>
        {!inHeader && detail && (
          <p className="text-xs leading-relaxed text-muted-foreground">
            {detail}
            {!busy &&
              status === 'needs_login' &&
              !hasCollected &&
              t(
                'pegolotti.suppliers.a778e8265670',
                ' The first collection starts after verification.'
              )}
          </p>
        )}
        {progress && <p className="text-xs tabular-nums text-muted-foreground">{progress}</p>}
        {!busy && (actionError || (!connected && error)) && (
          <p
            className="break-words text-sm text-destructive"
            role={actionError ? 'alert' : undefined}
          >
            {(actionError || error)?.slice(0, 250)}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {portalBusy?.kind === 'catalogue' && onViewCatalogue && (
          <Button type="button" size="sm" variant="outline" onClick={onViewCatalogue}>
            {t('pegolotti.suppliers.2f059ea45d3d', 'Track catalogue import')}
          </Button>
        )}
        <Button
          ref={connect}
          size="sm"
          variant={connected || awaiting ? 'outline' : 'default'}
          aria-disabled={disabled}
          onClick={disabled ? undefined : onConnect}
        >
          <KeyRound aria-hidden="true" />
          {connected
            ? t('pegolotti.suppliers.30a3c7ca30e1', 'Open portal')
            : awaiting
              ? t('pegolotti.suppliers.3c7efee37337', 'Return to portal')
              : hasCollected
                ? t('pegolotti.suppliers.b65c2af9b7e9', 'Reconnect {{value0}}', {
                    value0: supplierName
                  })
                : t('pegolotti.suppliers.72673d04bc1d', 'Connect {{value0}}', {
                    value0: supplierName
                  })}
        </Button>
        {(awaiting || status === 'failed' || (!connected && hasCollected)) && (
          <Button
            ref={verify}
            size="sm"
            variant={awaiting ? 'default' : 'outline'}
            aria-disabled={disabled}
            onClick={disabled ? undefined : onCheckConnection}
          >
            <RefreshCw aria-hidden="true" />
            {awaiting
              ? t('pegolotti.suppliers.2a67bb9c726d', "I'm done, verify")
              : t('pegolotti.suppliers.f06c377d81e8', 'Check connection')}
          </Button>
        )}
        {connected && !busy && onRememberCredentials && (
          <Button type="button" size="sm" variant="ghost" onClick={onRememberCredentials}>
            {t('pegolotti.supplierCredentials.remember', 'Remember your credentials')}
          </Button>
        )}
        {inHeader && importing && onViewImports && (
          <Button type="button" size="sm" variant="ghost" onClick={onViewImports}>
            {t('pegolotti.suppliers.ba8ab745871a', 'Track import')}
          </Button>
        )}
      </div>
      {inHeader && detail && <p className="basis-full text-xs text-muted-foreground">{detail}</p>}
    </div>
  )
}
