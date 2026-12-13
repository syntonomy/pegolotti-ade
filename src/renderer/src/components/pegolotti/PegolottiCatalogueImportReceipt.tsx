import { useEffect, useState } from 'react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store'
import type { PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import type { PegolottiSupplierWorkDetail } from '../../../../shared/pegolotti-supplier-collection-activity'
import { formatPegolottiDate } from './pegolotti-format'
import { useTranslate } from '@/i18n/use-translate'

type CatalogueImport = PegolottiSupplierWorkDetail['catalogue']

const partialMessages = {
  'unrecognized-format': 'Le connecteur ne reconnaît pas le format de certaines fiches.',
  variants: 'Le connecteur n’a pas pu lire toutes les variantes du portail.',
  'removed-products': 'Le fournisseur a retiré certaines fiches.',
  'portal-limit': 'La pagination du portail n’a pas donné accès à toutes les références annoncées.',
  'missing-details': 'Le portail a listé des références sans fournir toutes leurs fiches.',
  unknown: 'La cause précise du relevé partiel n’a pas été enregistrée.'
} satisfies Record<NonNullable<CatalogueImport['partialReason']>, string>

const counts = new Intl.NumberFormat('fr-FR')

function CatalogueDiagnostic({
  supplierId,
  profileId,
  runId
}: {
  supplierId: PegolottiLiveSupplierId
  profileId: string
  runId?: string
}): React.JSX.Element {
  const t = useTranslate()
  const [logId, setLogId] = useState<string>()
  const logs = window.api?.pegolotti?.logs
  useEffect(() => {
    if (!logs || !runId) {
      return
    }
    let active = true
    void logs({ supplierId, operation: 'catalogue' })
      .then(({ items }) => {
        if (active) {
          setLogId(
            items.find((entry) => entry.runId === runId && entry.code !== 'product-unavailable')?.id
          )
        }
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [logs, runId, supplierId])

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={() => {
        const current = useAppStore.getState()
        if (current.activeOrcaProfileId === profileId && !current.orcaProfileSwitching) {
          requestPegolottiNavigation({
            destination: 'logs',
            ...(logId && { logFocus: { id: logId, profileId } })
          })
        }
      }}
    >
      {logId
        ? t('pegolotti.catalogue.cabf38520694', 'View diagnostics')
        : t('pegolotti.catalogue.348d722044e1', 'Open Logs')}
    </Button>
  )
}

export function PegolottiCatalogueImportReceipt({
  catalogue,
  supplierId,
  profileId,
  onOpenCatalogue
}: {
  catalogue?: CatalogueImport
  supplierId: PegolottiLiveSupplierId
  profileId: string | null
  onOpenCatalogue: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const partial = catalogue?.status === 'partial'
  const interrupted = catalogue?.status === 'paused' || catalogue?.status === 'failed'
  const issue = partial
    ? partialMessages[catalogue.partialReason ?? 'unknown']
    : interrupted
      ? (catalogue.error ?? 'Le relevé peut être repris depuis le catalogue.')
      : null
  const unit = catalogue?.progressUnit === 'variants' ? 'Variantes' : 'Références'
  const total = catalogue?.expectedCount
  const examined = catalogue?.inspectedCount
  const remaining = total == null || examined === undefined ? null : total - examined
  const details = [
    [`${unit} non examinées`, remaining && remaining > 0 ? remaining : undefined],
    [`${unit} avec des détails manquants`, catalogue?.missingCount || undefined],
    ['Fiches enregistrées pendant ce relevé', catalogue?.importedCount],
    ['Fiches consultables', catalogue?.count],
    [
      t('pegolotti.catalogue.categoriesCovered', 'Categories covered'),
      catalogue?.categoryCount || undefined
    ]
  ] as const
  const retryAt = catalogue?.retryAt

  return (
    <div className="space-y-3">
      {issue && <p className="text-sm">{issue}</p>}
      {catalogue && catalogue.status !== 'idle' && (
        <dl className="grid max-w-sm grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 text-xs">
          {details.map(([label, number]) =>
            number === undefined ? null : (
              <div key={label} className="contents">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="text-right tabular-nums">{counts.format(number)}</dd>
              </div>
            )
          )}
        </dl>
      )}
      {retryAt && Number.isFinite(Date.parse(retryAt)) && (
        <p className="text-xs text-muted-foreground">
          {t('pegolotti.catalogue.252464aadbc0', 'Next possible attempt on')}{' '}
          <time dateTime={retryAt}>{formatPegolottiDate(retryAt)}</time>
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onOpenCatalogue}>
          {interrupted
            ? t('pegolotti.catalogue.38f2d5607380', 'Resume in catalogue')
            : t('pegolotti.catalogue.de8e7abfe11b', 'Open catalogue')}
        </Button>
        {(partial || interrupted) && profileId && window.api?.pegolotti?.logs && (
          <CatalogueDiagnostic
            key={`${profileId}:${supplierId}:${catalogue.runId ?? ''}`}
            supplierId={supplierId}
            profileId={profileId}
            runId={catalogue.runId}
          />
        )}
      </div>
    </div>
  )
}
