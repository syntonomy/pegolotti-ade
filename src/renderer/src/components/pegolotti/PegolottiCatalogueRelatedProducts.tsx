import { ArrowRight } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store'
import type { PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import type {
  PegolottiCatalogueProduct,
  PegolottiCatalogueRelation
} from '../../../../shared/pegolotti-catalogue'
import { PEGOLOTTI_STORE_RELATIONSHIP_LABELS } from '../../../../shared/pegolotti-restaurant-store'
import { formatPegolottiAmount } from './pegolotti-format'
import { useTranslate } from '@/i18n/use-translate'

type Api = NonNullable<Window['api']['pegolotti']>
type RelatedProduct = Pick<PegolottiCatalogueProduct, 'id' | 'supplierId'>

export function PegolottiCatalogueRelatedProducts({
  product,
  read,
  supplierName,
  onOpenReference
}: {
  product: RelatedProduct
  read: NonNullable<Api['catalogueRelatedProducts']>
  supplierName: (supplierId: PegolottiLiveSupplierId) => string
  onOpenReference: (offer: RelatedProduct) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const profileId = useAppStore((state) => state.activeOrcaProfileId)
  const [relations, setRelations] = useState<PegolottiCatalogueRelation[] | null>(null)
  const [failed, setFailed] = useState(false)
  const { id, supplierId } = product
  useEffect(() => {
    if (!profileId) {
      return
    }
    let current = true
    void read({ profileId, supplierId, productId: id }).then(
      (value) => {
        if (current) {
          setRelations(value ?? [])
        }
      },
      () => {
        if (current) {
          setFailed(true)
        }
      }
    )
    return () => {
      current = false
    }
  }, [profileId, supplierId, id, read])

  if (failed) {
    return (
      <p role="status">
        {t('pegolotti.products.0fdd86fed2b7', 'Could not read linked references.')}
      </p>
    )
  }
  if (!relations) {
    return null
  }
  if (!relations.length) {
    return (
      <p className="text-muted-foreground">
        {t('pegolotti.products.3feb79a59cf4', 'No references linked by supplier data.')}
      </p>
    )
  }
  return (
    <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
      {relations.map(({ offer, relationship }) => (
        <li key={JSON.stringify([offer.supplierId, offer.id])}>
          <Button
            type="button"
            variant="ghost"
            className="h-auto min-h-12 w-full justify-between gap-3 rounded-none px-3 py-2 text-left whitespace-normal"
            onClick={() => onOpenReference(offer)}
          >
            <span className="min-w-0">
              <span className="block wrap-anywhere">{offer.name}</span>
              <span className="block text-xs font-normal text-muted-foreground">
                {[supplierName(offer.supplierId), offer.reference, offer.packaging]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
            <span className="flex shrink-0 flex-wrap items-center justify-end gap-x-3 gap-y-1">
              {offer.amountCents != null && (
                <span className="tabular-nums">
                  {[formatPegolottiAmount(offer.amountCents), offer.taxBasis]
                    .filter(Boolean)
                    .join(' ')}
                </span>
              )}
              <Badge variant="secondary">{PEGOLOTTI_STORE_RELATIONSHIP_LABELS[relationship]}</Badge>
              <ArrowRight aria-hidden="true" />
            </span>
          </Button>
        </li>
      ))}
    </ul>
  )
}
