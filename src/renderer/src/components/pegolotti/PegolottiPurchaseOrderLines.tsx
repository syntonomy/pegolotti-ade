import { Equal, Package, Shuffle, Star, Tag } from 'lucide-react'

import { Badge } from '@/components/ui/badge'

import {
  pegolottiSupplierName,
  type PegolottiSupplierDirectoryEntry
} from '../../../../shared/pegolotti'
import type {
  PegolottiPurchaseEvidence,
  PegolottiPurchaseEvidenceLine
} from '../../../../shared/pegolotti-purchase-statistics'

import {
  PEGOLOTTI_STORE_RELATIONSHIP_LABELS,
  type PegolottiStoreUnit
} from '../../../../shared/pegolotti-restaurant-store'
import { formatPegolottiAmount, formatPegolottiUnitPrice } from './pegolotti-format'
import { formatPurchaseQuantity, purchaseQuantities } from './pegolotti-purchase-history-format'

import { useTranslate } from '@/i18n/use-translate'

export function PurchaseReferenceMarkers({ line }: { line: PegolottiPurchaseEvidenceLine }) {
  const t = useTranslate()
  const referenceMarkers = {
    default: {
      icon: Star,
      label: t('pegolotti.orders.76d8bb627338', 'Default for purchases')
    },
    identique: { icon: Equal, label: PEGOLOTTI_STORE_RELATIONSHIP_LABELS.identique },
    autre_conditionnement: {
      icon: Package,
      label: PEGOLOTTI_STORE_RELATIONSHIP_LABELS.autre_conditionnement
    },
    alternative: { icon: Shuffle, label: PEGOLOTTI_STORE_RELATIONSHIP_LABELS.alternative }
  }
  const marker = line.referenceRelation ? referenceMarkers[line.referenceRelation] : undefined
  const Icon = marker?.icon
  return (
    <div className="flex flex-wrap gap-1 empty:hidden">
      {marker && Icon && (
        <Badge variant="outline">
          <Icon aria-hidden="true" /> {marker.label}
        </Badge>
      )}
      {line.promotion && (
        <Badge variant="secondary">
          <Tag aria-hidden="true" /> {t('pegolotti.orders.9e2416628211', 'Promo')}
        </Badge>
      )}
    </div>
  )
}

export function PurchaseOrderLines({
  order,
  unit,
  suppliers
}: {
  order: PegolottiPurchaseEvidence
  unit: PegolottiStoreUnit
  suppliers: readonly PegolottiSupplierDirectoryEntry[]
}) {
  const t = useTranslate()
  return (
    <ul
      aria-label={t('pegolotti.orders.3f27d3b1411f', 'Documented order lines')}
      className="divide-y divide-border"
    >
      {order.lines?.map((line) => (
        <li
          key={line.lineNumber}
          className="grid gap-2 py-2 sm:grid-cols-[minmax(0,2fr)_1fr_1fr_1fr]"
        >
          <div className="min-w-0">
            <p className="font-medium wrap-anywhere">{line.name}</p>
            <p className="text-xs text-muted-foreground">
              {[
                line.reference && `Réf. ${line.reference}`,
                line.printedPackQuantity && `Colisage imprimé ${line.printedPackQuantity}`
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
            {line.defaultReference && (
              <p className="mt-1 text-xs text-muted-foreground wrap-anywhere">
                <span className="font-medium">
                  {t('pegolotti.orders.743acd66eee3', 'Default purchase reference')}
                </span>
                <br />
                {[
                  line.defaultReference.name,
                  pegolottiSupplierName(line.defaultReference.supplierId, suppliers),
                  line.defaultReference.reference && `Réf. ${line.defaultReference.reference}`
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            )}
          </div>
          <div className="tabular-nums">
            <p className="text-xs text-muted-foreground">
              {t('pegolotti.orders.93440a85a8e5', 'Documented quantity')}
            </p>
            <p>
              {line.orderedQuantity === null
                ? '—'
                : purchaseQuantities.format(line.orderedQuantity)}
            </p>
            {line.orderedQuantity !== null && (
              <p className="text-xs text-muted-foreground">
                {line.billingUnit || t('pegolotti.orders.9608c19e3f49', 'Unlabelled unit')}
              </p>
            )}
            {line.storeQuantity !== null && (
              <p className="text-xs text-muted-foreground">
                {t('pegolotti.orders.2c1148a4185c', 'Store ·')}{' '}
                {formatPurchaseQuantity(line.storeQuantity, unit)}
              </p>
            )}
          </div>
          <div className="tabular-nums">
            <p className="text-xs text-muted-foreground">
              {t('pegolotti.orders.b868d5b38615', 'Document unit price')}
            </p>
            <p>
              {line.unitPriceMicros === null
                ? '—'
                : [formatPegolottiUnitPrice(line.unitPriceMicros), line.taxBasis]
                    .filter(Boolean)
                    .join(' ')}
            </p>
          </div>
          <div className="tabular-nums">
            <p className="text-xs text-muted-foreground">
              {t('pegolotti.orders.37f1a32cab32', 'Amount excluding tax')}
            </p>
            <p>{line.amountHtCents === null ? '—' : formatPegolottiAmount(line.amountHtCents)}</p>
          </div>
        </li>
      ))}
    </ul>
  )
}
