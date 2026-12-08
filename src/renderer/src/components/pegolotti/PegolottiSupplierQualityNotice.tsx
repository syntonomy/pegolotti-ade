import { useAppStore } from '@/store'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import type { PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import { usePegolottiCataloguePage } from './use-pegolotti-catalogue-page'
import { PegolottiCatalogueQualityNotice } from './PegolottiCatalogueQualityIssues'

type Api = Pick<NonNullable<Window['api']['pegolotti']>, 'catalogueProducts' | 'onSupplierChange'>
const keepFirstPage = () => undefined

function SupplierQualitySummary({
  api,
  supplierId
}: {
  api: Api
  supplierId: PegolottiLiveSupplierId
}) {
  const { page } = usePegolottiCataloguePage(
    api,
    supplierId,
    { query: '', offset: 0, limit: 1 },
    keepFirstPage
  )
  return (
    <PegolottiCatalogueQualityNotice
      count={page?.state.qualityWarningCount}
      onView={() =>
        requestPegolottiNavigation({
          destination: 'catalogue',
          supplierId,
          filters: { catalogue: { qualityIssuesOnly: true } }
        })
      }
    />
  )
}

export function PegolottiSupplierQualityNotice({
  supplierId
}: {
  supplierId: PegolottiLiveSupplierId
}) {
  const api = window.api?.pegolotti
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  return profileId &&
    typeof api?.catalogueProducts === 'function' &&
    typeof api.onSupplierChange === 'function' ? (
    <SupplierQualitySummary key={`${profileId}:${supplierId}`} api={api} supplierId={supplierId} />
  ) : null
}
