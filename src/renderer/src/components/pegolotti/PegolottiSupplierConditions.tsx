import { useAppStore } from '@/store'
import type { PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import { PegolottiDeclaredSupplierConditions } from './PegolottiDeclaredSupplierConditions'
import { PegolottiSupplierMinimumScope } from './PegolottiSupplierMinimumScope'
import { PegolottiSupplierPriceFulfillment } from './PegolottiSupplierPriceFulfillment'
import { useTranslate } from '@/i18n/use-translate'

export function PegolottiSupplierConditions({
  supplierId,
  onOpenChat
}: {
  supplierId: PegolottiLiveSupplierId
  onOpenChat?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  const api = window.api?.pegolotti
  return (
    <section
      aria-label={t('pegolotti.suppliers.2475b512c3ec', 'Purchase terms')}
      className="space-y-3 text-sm"
    >
      <h3 className="font-semibold">{t('pegolotti.suppliers.2475b512c3ec', 'Purchase terms')}</h3>
      {profileId && (
        <PegolottiSupplierMinimumScope
          key={`${profileId}:${supplierId}:minimum-scope`}
          profileId={profileId}
          supplierId={supplierId}
        />
      )}
      {profileId && (
        <PegolottiSupplierPriceFulfillment
          key={`${profileId}:${supplierId}:price-fulfillment`}
          profileId={profileId}
          supplierId={supplierId}
        />
      )}
      {profileId && api && onOpenChat ? (
        <PegolottiDeclaredSupplierConditions
          key={`${profileId}:${supplierId}:declared`}
          api={api}
          profileId={profileId}
          supplierId={supplierId}
          onOpenChat={onOpenChat}
        />
      ) : (
        <p role="status" className="text-muted-foreground">
          {t(
            'pegolotti.suppliers.0f044732659e',
            "This supplier's terms are temporarily unavailable."
          )}
        </p>
      )}
    </section>
  )
}
