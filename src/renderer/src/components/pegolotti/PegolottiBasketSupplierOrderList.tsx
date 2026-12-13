import {
  pegolottiSupplierName,
  type PegolottiLiveSupplierId,
  type PegolottiSupplierDirectoryEntry
} from '../../../../shared/pegolotti'
import type { PegolottiBasketLine } from '../../../../shared/pegolotti-basket'
import { PegolottiSupplierOrderPortalButton } from './PegolottiSupplierOrderPortalButton'
import { useTranslate } from '@/i18n/use-translate'

type OpenOrderPortal = NonNullable<Window['api']['pegolotti']>['openSupplierOrderPortal']

/** What to order by hand from suppliers whose cart Pegolotti cannot fill. */
export function PegolottiBasketSupplierOrderList({
  suppliers,
  lines,
  directory,
  profileId,
  openOrderPortal,
  disabled
}: {
  suppliers: readonly PegolottiLiveSupplierId[]
  lines: readonly PegolottiBasketLine[]
  directory: readonly PegolottiSupplierDirectoryEntry[]
  profileId: string
  openOrderPortal?: OpenOrderPortal
  disabled: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!suppliers.length) {
    return null
  }
  return (
    <section
      aria-label={t('pegolotti.baskets.orderList.label', 'To order separately')}
      className="space-y-2"
    >
      <p className="text-xs text-muted-foreground">
        {t(
          'pegolotti.baskets.orderList.hint',
          'Pegolotti cannot fill these carts. The other carts are prepared anyway; order these items yourself from the supplier.'
        )}
      </p>
      {suppliers.map((supplierId) => {
        const name = pegolottiSupplierName(supplierId, directory)
        const portal = directory.some(({ id, orderPortal }) => id === supplierId && orderPortal)
        return (
          <div key={supplierId} className="space-y-1.5 rounded-lg border border-border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-semibold">{name}</h4>
              {openOrderPortal && portal && (
                <PegolottiSupplierOrderPortalButton
                  open={openOrderPortal}
                  profileId={profileId}
                  supplierId={supplierId}
                  supplierName={name}
                  disabled={disabled}
                />
              )}
            </div>
            <ul className="space-y-1 text-xs">
              {lines
                .filter((line) => line.supplierId === supplierId)
                .map(({ supplierProductId, offerName, supplierReference, packs }) => (
                  <li
                    key={supplierProductId}
                    className="flex flex-wrap justify-between gap-x-2 tabular-nums"
                  >
                    <span>
                      {offerName}
                      {supplierReference && (
                        <span className="text-muted-foreground">
                          {' '}
                          · {t('pegolotti.baskets.7d5174513261', 'Ref.')} {supplierReference}
                        </span>
                      )}
                    </span>
                    <span className="font-medium">
                      {packs.toLocaleString('fr-FR')}{' '}
                      {t('pegolotti.baskets.3d746c2e9037', 'packages')}
                    </span>
                  </li>
                ))}
            </ul>
          </div>
        )
      })}
    </section>
  )
}
