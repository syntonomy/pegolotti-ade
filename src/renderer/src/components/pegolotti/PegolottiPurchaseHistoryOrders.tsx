import {
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Equal,
  Package,
  Search,
  Shuffle,
  Star,
  Tag
} from 'lucide-react'
import { Fragment, useId, useState } from 'react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useAppStore } from '@/store'
import {
  pegolottiSupplierName,
  type PegolottiSupplierDirectoryEntry
} from '../../../../shared/pegolotti'
import type {
  PegolottiPurchaseEvidence,
  PegolottiPurchaseEvidenceLine
} from '../../../../shared/pegolotti-purchase-statistics'
import {
  pegolottiRecordSearch,
  pegolottiRecordWithinDates
} from '../../../../shared/pegolotti-price-record-filters'
import {
  PEGOLOTTI_STORE_RELATIONSHIP_LABELS,
  type PegolottiStoreUnit
} from '../../../../shared/pegolotti-restaurant-store'
import {
  formatPegolottiAmount,
  formatPegolottiDate,
  formatPegolottiDateRange,
  formatPegolottiUnitPrice
} from './pegolotti-format'
import {
  formatPurchaseQuantity,
  purchaseOrderCount,
  purchaseQuantities
} from './pegolotti-purchase-history-format'
import type { PurchaseHistoryBucketSelection } from './pegolotti-purchase-history-series'

const pageSize = 20
const referenceMarkers = {
  default: { icon: Star, label: 'Par défaut à l’achat' },
  identique: { icon: Equal, label: PEGOLOTTI_STORE_RELATIONSHIP_LABELS.identique },
  autre_conditionnement: {
    icon: Package,
    label: PEGOLOTTI_STORE_RELATIONSHIP_LABELS.autre_conditionnement
  },
  alternative: { icon: Shuffle, label: PEGOLOTTI_STORE_RELATIONSHIP_LABELS.alternative }
}

function PurchaseReferenceMarkers({ line }: { line: PegolottiPurchaseEvidenceLine }) {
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
          <Tag aria-hidden="true" /> Promo
        </Badge>
      )}
    </div>
  )
}

function PurchaseOrderLines({
  order,
  unit,
  suppliers
}: {
  order: PegolottiPurchaseEvidence
  unit: PegolottiStoreUnit
  suppliers: readonly PegolottiSupplierDirectoryEntry[]
}) {
  return (
    <ul aria-label="Lignes documentées de la commande" className="divide-y divide-border">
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
                <span className="font-medium">Référence par défaut à l’achat</span>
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
            <p className="text-xs text-muted-foreground">Quantité documentée</p>
            <p>
              {line.orderedQuantity === null
                ? '—'
                : purchaseQuantities.format(line.orderedQuantity)}
            </p>
            {line.orderedQuantity !== null && (
              <p className="text-xs text-muted-foreground">
                {line.billingUnit || 'Unité non libellée'}
              </p>
            )}
            {line.storeQuantity !== null && (
              <p className="text-xs text-muted-foreground">
                Magasin · {formatPurchaseQuantity(line.storeQuantity, unit)}
              </p>
            )}
          </div>
          <div className="tabular-nums">
            <p className="text-xs text-muted-foreground">Prix unitaire du document</p>
            <p>
              {line.unitPriceMicros === null
                ? '—'
                : [formatPegolottiUnitPrice(line.unitPriceMicros), line.taxBasis]
                    .filter(Boolean)
                    .join(' ')}
            </p>
          </div>
          <div className="tabular-nums">
            <p className="text-xs text-muted-foreground">Montant HT</p>
            <p>{line.amountHtCents === null ? '—' : formatPegolottiAmount(line.amountHtCents)}</p>
          </div>
        </li>
      ))}
    </ul>
  )
}

export function PegolottiPurchaseHistoryOrders({
  orders,
  unit,
  profileId,
  suppliers,
  bucket,
  onClearBucket
}: {
  orders: readonly PegolottiPurchaseEvidence[]
  unit: PegolottiStoreUnit
  profileId: string
  suppliers: readonly PegolottiSupplierDirectoryEntry[]
  bucket: PurchaseHistoryBucketSelection | null
  onClearBucket: () => void
}) {
  const [query, setQuery] = useState('')
  const [opened, setOpened] = useState<string | null>(null)
  const searchId = useId()
  const [visibleCount, setVisibleCount] = useState(pageSize)
  const matches = pegolottiRecordSearch(query)
  const results = orders.filter(
    (order) =>
      (!bucket || pegolottiRecordWithinDates(order.date, bucket.from, bucket.through)) &&
      matches(
        order.orderReference,
        pegolottiSupplierName(order.supplierId, suppliers),
        ...order.labels,
        ...(order.lines ?? []).flatMap(({ name, reference }) => [name, reference])
      )
  )
  const visible = results.slice(0, visibleCount)

  return (
    <section className="min-w-0 space-y-3" aria-label="Commandes de l’article">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0 space-y-1.5 sm:max-w-sm sm:flex-1">
          <Label htmlFor={searchId} className="text-xs text-muted-foreground">
            Rechercher une commande
          </Label>
          <div className="relative">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              id={searchId}
              type="search"
              placeholder="Commande, référence ou libellé"
              className="pl-9"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value)
                setVisibleCount(pageSize)
              }}
            />
          </div>
        </div>
        {bucket && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span>{formatPegolottiDateRange(bucket.from, bucket.through)}</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                onClearBucket()
                setVisibleCount(pageSize)
              }}
            >
              Toute la période choisie
            </Button>
          </div>
        )}
      </div>
      {visible.length ? (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <p className="font-medium">{purchaseOrderCount(results.length)}</p>
            {visible.some((order) => order.lines?.some((line) => !line.defaultReference)) && (
              <p className="text-xs text-muted-foreground">
                Référence par défaut de l’époque inconnue pour certaines commandes.
              </p>
            )}
          </div>
          <div className="scrollbar-sleek overflow-x-auto rounded-lg border border-border">
            <table aria-label="Commandes de l’article" className="w-full text-left text-sm">
              <thead className="bg-muted text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Date
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Fournisseur et référence
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Commande
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    Quantité magasin
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium whitespace-nowrap">
                    Montant HT
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {visible.map((order) => {
                  const expanded = opened === order.id
                  const Chevron = expanded ? ChevronDown : ChevronRight
                  return (
                    <Fragment key={order.id}>
                      <tr className="align-top">
                        <td className="px-3 py-2 whitespace-nowrap">
                          {order.date ? (
                            <time dateTime={order.date}>
                              {formatPegolottiDate(order.date.slice(0, 10))}
                            </time>
                          ) : (
                            'Date inconnue'
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <p className="font-medium">
                            {pegolottiSupplierName(order.supplierId, suppliers)}
                          </p>
                          {!!order.lines?.length && (
                            <ul className="mt-1 space-y-1.5" aria-label="Références achetées">
                              {order.lines.map((line) => (
                                <li key={line.lineNumber} className="space-y-1">
                                  <p className="text-xs text-muted-foreground wrap-anywhere">
                                    {line.reference ? `Réf. ${line.reference}` : line.name}
                                  </p>
                                  <PurchaseReferenceMarkers line={line} />
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <Button
                            type="button"
                            size="xs"
                            variant="link"
                            className="h-auto max-w-full px-0 text-left wrap-anywhere whitespace-normal"
                            onClick={() => {
                              const state = useAppStore.getState()
                              if (
                                state.activeOrcaProfileId === profileId &&
                                !state.orcaProfileSwitching
                              ) {
                                requestPegolottiNavigation({
                                  destination: 'orders',
                                  supplierId: order.supplierId,
                                  orderFocus: { profileId, id: order.orderId }
                                })
                              }
                            }}
                          >
                            {order.orderReference ?? 'Voir la commande'}
                            <ArrowUpRight aria-hidden="true" />
                          </Button>
                          {order.orderProvenance === 'reconstructed' && (
                            <p className="text-xs text-muted-foreground">Reconstituée</p>
                          )}
                          {!!order.lines?.length && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              aria-expanded={expanded}
                              className="-ml-1"
                              onClick={() => setOpened(expanded ? null : order.id)}
                            >
                              <Chevron aria-hidden="true" />
                              {expanded ? 'Masquer les lignes' : 'Afficher les lignes'}
                            </Button>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                          {order.quantity === null
                            ? '—'
                            : formatPurchaseQuantity(order.quantity, unit)}
                          {order.quantity !== null &&
                            order.lines?.some((line) => line.storeQuantity === null) && (
                              <p className="text-xs text-muted-foreground">Partielle</p>
                            )}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                          {order.amountHtCents === null
                            ? '—'
                            : formatPegolottiAmount(order.amountHtCents)}
                          {order.amountHtCents !== null &&
                            order.lines?.some((line) => line.amountHtCents === null) && (
                              <p className="text-xs text-muted-foreground">Partiel</p>
                            )}
                        </td>
                      </tr>
                      {expanded && (
                        <tr className="bg-muted/30">
                          <td colSpan={5} className="px-3 py-1">
                            <PurchaseOrderLines order={order} unit={unit} suppliers={suppliers} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
          {results.length > visible.length && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setVisibleCount((count) => count + pageSize)}
            >
              Afficher plus de commandes
            </Button>
          )}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          Aucune commande ne correspond à cette sélection.
        </p>
      )}
    </section>
  )
}
