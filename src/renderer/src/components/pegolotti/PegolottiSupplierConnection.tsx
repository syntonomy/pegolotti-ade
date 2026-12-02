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

const connectionLabels: Record<PegolottiConnectionStatus, { title: string; detail: string }> = {
  needs_login: {
    title: 'Connexion requise',
    detail: 'Identifiez-vous sur le portail du fournisseur.'
  },
  awaiting_login: {
    title: 'Connexion dans le portail',
    detail:
      'Identifiez-vous dans la fenêtre du fournisseur, puis fermez-la pour vérifier la session.'
  },
  checking: {
    title: 'Vérification en cours',
    detail: 'Pegolotti vérifie la session du portail.'
  },
  connected: {
    title: 'Session vérifiée',
    detail: ''
  },
  failed: {
    title: 'Connexion à vérifier',
    detail: 'Rouvrez le portail fournisseur ou réessayez de vérifier la connexion.'
  }
}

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
  onViewImports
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
}): React.JSX.Element {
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
          title: 'Premier relevé en cours',
          detail: 'Pegolotti lit les données disponibles sur le portail.'
        }
      : opening
        ? { title: 'Ouverture du portail', detail: `La fenêtre ${supplierName} s’ouvre.` }
        : connected && inHeader
          ? { title: 'Connecté', detail: '' }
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
              ' Le premier relevé démarre après vérification.'}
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
            Suivre l’import du catalogue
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
            ? 'Ouvrir le portail'
            : awaiting
              ? 'Revenir au portail'
              : hasCollected
                ? `Reconnecter ${supplierName}`
                : `Connecter ${supplierName}`}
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
            {awaiting ? 'J’ai terminé, vérifier' : 'Vérifier la connexion'}
          </Button>
        )}
        {inHeader && importing && onViewImports && (
          <Button type="button" size="sm" variant="ghost" onClick={onViewImports}>
            Suivre l’import
          </Button>
        )}
      </div>
      {inHeader && detail && <p className="basis-full text-xs text-muted-foreground">{detail}</p>}
    </div>
  )
}
