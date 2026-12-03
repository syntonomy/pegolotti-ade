import { Download, History } from 'lucide-react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { Progress } from '@/components/ui/progress'
import { useAppStore } from '@/store'
import type { PegolottiCatalogueState } from '../../../../shared/pegolotti-catalogue'
import type { PegolottiConnectionStatus } from '../../../../shared/pegolotti'
import { formatPegolottiDate } from './pegolotti-format'
import { useTranslate } from '@/i18n/use-translate'

const number = new Intl.NumberFormat('fr-FR').format

export function PegolottiCatalogueImportActions({
  state,
  connectionStatus,
  running,
  onImport
}: {
  state?: PegolottiCatalogueState
  connectionStatus?: PegolottiConnectionStatus | null
  running: boolean
  onImport: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!state) {
    return null
  }
  const { status, supplierId } = state
  const disconnectedCart =
    state.cartAvailable && connectionStatus != null && connectionStatus !== 'connected'
  const needsConnection =
    disconnectedCart || (status === 'failed' && state.failureReason === 'login-required')
  const label = needsConnection
    ? 'Reconnecter le fournisseur'
    : status === 'paused' || status === 'failed'
      ? 'Reprendre l’import'
      : state.count
        ? 'Actualiser le catalogue'
        : 'Importer le catalogue'
  function openImport(): void {
    const { activeOrcaProfileId: profileId, orcaProfileSwitching } = useAppStore.getState()
    if (!profileId || orcaProfileSwitching) {
      return
    }
    requestPegolottiNavigation({
      destination: 'suppliers',
      supplierId,
      importsFocus: { profileId }
    })
  }

  function reconnect(): void {
    const { activeOrcaProfileId: profileId, orcaProfileSwitching } = useAppStore.getState()
    if (!profileId || orcaProfileSwitching) {
      return
    }
    requestPegolottiNavigation({
      destination: 'suppliers',
      supplierId,
      ...(profileId && { connectionFocus: { profileId } })
    })
  }

  return (
    <>
      {disconnectedCart && (
        <p role="status" className="text-xs text-muted-foreground">
          {t(
            'pegolotti.catalogue.cartConnectionRequired',
            'The cart requires a supplier connection.'
          )}
        </p>
      )}
      {!running && (status === 'failed' || status === 'partial') && (
        <Button variant="ghost" size="sm" onClick={openImport}>
          <History aria-hidden="true" />{' '}
          {t('pegolotti.catalogue.48a836810869', 'View latest import')}
        </Button>
      )}
      {state.importAvailable && (
        <Button size="sm" disabled={running} onClick={needsConnection ? reconnect : onImport}>
          {running ? <LoadingSpinner /> : <Download aria-hidden="true" />}
          {running ? t('pegolotti.catalogue.ed9972c55200', 'Importing…') : label}
        </Button>
      )}
      {disconnectedCart && !state.importAvailable && (
        <Button variant="outline" size="sm" onClick={reconnect}>
          {t('pegolotti.desktop.34c6645f059d', 'View supplier')}
        </Button>
      )}
    </>
  )
}

export function PegolottiCatalogueImport({
  state,
  starting
}: {
  state?: PegolottiCatalogueState
  starting: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!starting && state?.status !== 'running') {
    return null
  }
  const active = state?.status === 'running' ? state : undefined
  const inspected = active?.inspectedCount ?? 0
  const expected = active?.expectedCount
  const total = expected != null && expected >= inspected ? expected : null
  const measured = active?.progressUnit !== undefined || total !== null
  const unit = active?.progressUnit === 'variants' ? 'variante' : 'référence'
  const percent = total ? Math.floor((100 * inspected) / total) : null
  const batches = active?.batches ?? 0
  const remaining = total === null ? null : total - inspected
  const imported = active?.importedCount
  const missing = active?.missingCount
  const counts = [
    imported !== undefined &&
      `${number(imported)} ${imported > 1 ? 'fiches enregistrées' : 'fiche enregistrée'}`,
    missing
      ? `${number(missing)} ${unit}${missing > 1 ? 's' : ''} avec des détails manquants`
      : null,
    remaining === null ? null : `${number(remaining)} ${unit}${remaining > 1 ? 's' : ''} à examiner`
  ].filter(Boolean)
  return (
    <Card size="sm" className="gap-3 border-border p-4">
      <div role="status" className="space-y-2 text-sm">
        <h2 className="flex items-center gap-2 font-semibold">
          <LoadingSpinner /> {t('pegolotti.catalogue.fb0354ed506c', 'Import in progress')}
        </h2>
        <p className="text-muted-foreground">
          {t('pegolotti.catalogue.4321ccec9636', 'Automatic Pegolotti collection')}
        </p>
        {batches === 0 ? (
          <p className="text-muted-foreground">
            {t('pegolotti.catalogue.9daa1e23a284', 'Checking connection and preparing collection…')}
          </p>
        ) : (
          <div className="space-y-1 tabular-nums">
            <p>
              {measured &&
                `${number(inspected)} ${unit}${inspected > 1 ? 's examinées' : ' examinée'}${total === null ? '' : ` sur ${number(total)}`} · `}
              {number(batches)}{' '}
              {batches > 1
                ? t('pegolotti.catalogue.559cdb028fe4', 'batches processed')
                : t('pegolotti.catalogue.1dc10796fc19', 'batch processed')}
              {percent !== null && ` · ${percent} %`}
            </p>
            {percent !== null && (
              <Progress
                aria-label={t('pegolotti.catalogue.5ba0a53d6757', 'Catalogue coverage reviewed')}
                value={percent}
              />
            )}
            {counts.length > 0 && <p className="text-muted-foreground">{counts.join(' · ')}</p>}
          </div>
        )}
        {active?.updatedAt && (
          <p className="text-xs text-muted-foreground">
            {t('pegolotti.catalogue.f7044f15c348', 'Last activity on')}{' '}
            <time dateTime={active.updatedAt}>{formatPegolottiDate(active.updatedAt)}</time>
          </p>
        )}
      </div>
    </Card>
  )
}
