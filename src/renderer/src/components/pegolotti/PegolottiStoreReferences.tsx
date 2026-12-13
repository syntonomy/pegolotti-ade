import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { CircleAlert, Star, Truck } from 'lucide-react'
import { isPegolottiCatalogueStale } from '../../../../shared/pegolotti-catalogue'
import { useNow } from '@/lib/window-activity/use-now'
import { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  PEGOLOTTI_STORE_RELATIONSHIP_LABELS,
  storeLinkRelationship,
  type PegolottiStoreOfferLink,
  type PegolottiStoreProductDetails,
  type PegolottiStoreUnit
} from '../../../../shared/pegolotti-restaurant-store'
import {
  pegolottiSupplierName,
  type PegolottiSupplierDirectoryEntry
} from '../../../../shared/pegolotti'
import { formatPegolottiAmount, formatPegolottiDate } from './pegolotti-format'
import { PegolottiOfferAvailability } from './PegolottiOfferAvailability'
import { PegolottiStoreOfferComparison } from './PegolottiStoreOfferComparison'
import type { PurchaseHistoryApi } from './PegolottiStorePurchaseHistory'
import { formatStoreQuantity } from './PegolottiStoreSelect'
import { PegolottiStoreProductMerges } from './PegolottiStoreProductMerges'
import { useTranslate } from '@/i18n/use-translate'

const smallPackAmount = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 3 })

function linkedPackQuantity(amount: number, unit: PegolottiStoreUnit): string {
  return amount < 1 && unit !== 'piece'
    ? `${smallPackAmount.format(amount * 1000)} ${unit === 'kg' ? 'g' : 'ml'}`
    : formatStoreQuantity(amount, unit)
}

function StoreReferenceRow({
  link,
  unit,
  suppliers,
  isDefault,
  pending,
  onEdit,
  onSetDefault,
  onWithdraw
}: {
  link: PegolottiStoreOfferLink
  unit: PegolottiStoreUnit
  suppliers: readonly PegolottiSupplierDirectoryEntry[]
  isDefault: boolean
  pending: boolean
  onEdit: (link: PegolottiStoreOfferLink) => void
  onSetDefault: (link: PegolottiStoreOfferLink) => void
  onWithdraw: (link: PegolottiStoreOfferLink) => void
}) {
  const t = useTranslate()
  const now = useNow(60 * 60_000)
  const offer = link.offer ?? link.offerWhenLinked
  const staleReading = Boolean(link.offer) && isPegolottiCatalogueStale(offer.observedAt, now)
  const relationship = link.kind === 'alternative' ? 'alternative' : link.relationshipToDefault
  const supplierPackaging = offer.packaging?.trim()
  const pack =
    link.quantityPerPack !== null && !link.packagingChanged
      ? linkedPackQuantity(link.quantityPerPack, unit)
      : null
  const otherSupplierPackaging =
    supplierPackaging &&
    supplierPackaging.toLowerCase().replace(/\s/g, '') !== pack?.toLowerCase().replace(/\s/g, '')
      ? supplierPackaging
      : null

  return (
    <li className="space-y-2 rounded-md border border-border bg-card p-3">
      <div className="flex flex-wrap items-start gap-2.5">
        <span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted">
          {isDefault ? (
            <Star aria-hidden="true" className="size-4" />
          ) : (
            <Truck aria-hidden="true" className="size-4" />
          )}
        </span>
        <div className="min-w-32 flex-1">
          <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="text-sm font-semibold">
              {pegolottiSupplierName(link.supplierId, suppliers)}
            </p>
            {isDefault ? (
              <Badge variant="secondary">
                {t('pegolotti.desktop.b832d22169e9', 'Default reference')}
              </Badge>
            ) : relationship && relationship !== 'alternative' ? (
              <Badge variant="outline">{PEGOLOTTI_STORE_RELATIONSHIP_LABELS[relationship]}</Badge>
            ) : null}
          </div>
          <p className="text-sm wrap-anywhere">{offer.name}</p>
          {offer.reference && (
            <p className="text-xs text-muted-foreground">
              {t('pegolotti.desktop.6e6092095291', 'Ref.')} {offer.reference}
            </p>
          )}
          {pack && (
            <p className="text-sm font-medium">
              {pack} {t('pegolotti.desktop.878648a1ae11', 'per package')}
            </p>
          )}
          {otherSupplierPackaging && (
            <p className="text-xs text-muted-foreground wrap-anywhere">
              {t('pegolotti.desktop.af15e7bd99c6', 'Supplier packaging ·')} {otherSupplierPackaging}
            </p>
          )}
        </div>
        {!link.offer ? (
          <Badge variant="secondary">
            {t('pegolotti.desktop.12d3551882f2', 'Missing from the catalogue')}
          </Badge>
        ) : link.packagingChanged ? (
          <Badge variant="warning">
            {t('pegolotti.desktop.76b5643710dc', 'Packaging to verify')}
          </Badge>
        ) : link.quantityPerPack === null ? (
          <Badge variant="warning">
            {t('pegolotti.desktop.24f46147514d', 'Quantity per package to confirm')}
          </Badge>
        ) : (
          <PegolottiOfferAvailability
            availability={offer.availability}
            stockEvidence={offer.stockEvidence}
          />
        )}
      </div>
      {relationship === 'alternative' && link.usageComment && (
        <p className="rounded-md bg-muted px-3 py-2 text-sm wrap-anywhere whitespace-pre-wrap">
          <span className="font-medium">{t('pegolotti.desktop.39df526f71f4', 'Terms of use')}</span>{' '}
          · {link.usageComment}
        </p>
      )}
      {staleReading && (
        <p className="flex items-center gap-1.5 text-xs text-status-warning-text">
          <CircleAlert aria-hidden="true" className="size-3.5 shrink-0" />
          {t('pegolotti.desktop.staleOfferReading', 'Price read more than 48 hours ago.')}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
        <p className="text-xs text-muted-foreground">
          {[
            link.offer &&
              (offer.amountCents == null
                ? 'Prix non publié'
                : [formatPegolottiAmount(offer.amountCents), offer.taxBasis]
                    .filter(Boolean)
                    .join(' ')),
            link.offer &&
              Number.isFinite(Date.parse(offer.observedAt)) &&
              `Relevé du ${formatPegolottiDate(offer.observedAt)}`
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
        <div className="flex flex-wrap gap-1">
          {!isDefault && link.kind === 'exact' && (
            <Button
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() => onSetDefault(link)}
            >
              <Star aria-hidden="true" /> {t('pegolotti.desktop.33cf8c1d0702', 'Set as default')}
            </Button>
          )}
          {(link.offer || relationship === 'alternative') && (
            <Button variant="ghost" size="sm" disabled={pending} onClick={() => onEdit(link)}>
              {link.offer
                ? t('pegolotti.desktop.0b05b56fda53', 'Edit')
                : t('pegolotti.desktop.928090549565', 'Edit terms')}
            </Button>
          )}
          <Button variant="ghost" size="sm" disabled={pending} onClick={() => onWithdraw(link)}>
            {t('pegolotti.desktop.5cf611034f84', 'Remove link')}
          </Button>
        </div>
      </div>
    </li>
  )
}

export function PegolottiStoreReferences({
  api,
  details,
  suppliers,
  profileId,
  onLink,
  onEdit,
  onUpdated
}: {
  api: PurchaseHistoryApi
  details: PegolottiStoreProductDetails
  suppliers: readonly PegolottiSupplierDirectoryEntry[]
  profileId?: string
  onLink: () => void
  onEdit: (link: PegolottiStoreOfferLink) => void
  onUpdated: (updated: PegolottiStoreProductDetails, action: 'default' | 'withdraw') => void
}) {
  const t = useTranslate()
  const { compareOffers } = api.restaurantStore
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string>()
  const defaultLink = details.offers.find((link) => link.id === details.defaultOfferLinkId)
  const references = details.offers.filter((link) => link.kind === 'exact' && link !== defaultLink)
  const alternatives = details.offers.filter((link) => link.kind === 'alternative')

  async function updateReference(
    link: PegolottiStoreOfferLink,
    action: 'default' | 'withdraw'
  ): Promise<void> {
    if (pending) {
      return
    }
    setPending(true)
    setError(undefined)
    await finishPegolottiAction(
      async () => {
        try {
          const updated =
            action === 'default'
              ? await api.restaurantStore.setDefaultOffer(details.product.id, link.id)
              : await api.restaurantStore.withdrawLink(details.product.id, link.id)
          onUpdated(updated, action)
        } catch {
          setError(
            action === 'default'
              ? 'La référence par défaut n’a pas pu être modifiée.'
              : 'Le lien n’a pas pu être retiré.'
          )
        }
      },
      () => {
        setPending(false)
      }
    )
  }

  const row = (link: PegolottiStoreOfferLink) => (
    <StoreReferenceRow
      key={link.id}
      link={link}
      unit={details.product.unit}
      suppliers={suppliers}
      isDefault={link === defaultLink}
      pending={pending}
      onEdit={onEdit}
      onSetDefault={(link) => void updateReference(link, 'default')}
      onWithdraw={(link) => void updateReference(link, 'withdraw')}
    />
  )
  return (
    <section
      className="space-y-3"
      aria-label={t('pegolotti.desktop.3192fd810195', 'Supplier references')}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold">
          {t('pegolotti.desktop.3192fd810195', 'Supplier references')}
        </h3>
        <div className="flex flex-wrap items-center gap-2 empty:hidden">
          {profileId && compareOffers && details.offers.length > 0 && (
            <PegolottiStoreOfferComparison
              key={`${profileId}:${details.product.id}`}
              product={details.product}
              profileId={profileId}
              suppliers={suppliers}
              read={compareOffers}
              singleReference={details.offers.length === 1}
            />
          )}
          <Button variant="outline" size="sm" disabled={pending} onClick={onLink}>
            {t('pegolotti.desktop.998b580dc577', 'Link a reference')}
          </Button>
        </div>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {details.offers.length === 0 ? (
        <p className="rounded-md bg-muted px-3 py-3 text-sm text-muted-foreground">
          {t('pegolotti.desktop.bba828ace8c8', 'No linked catalogue references.')}
        </p>
      ) : (
        <>
          {!defaultLink && (
            <p className="text-sm text-muted-foreground">
              {t('pegolotti.desktop.932a170993a3', 'No default reference.')}
            </p>
          )}
          {defaultLink && <ul className="space-y-2">{row(defaultLink)}</ul>}
          {references.length > 0 && (
            <div className="space-y-2 pt-2">
              <h4 className="text-sm font-semibold">
                {t('pegolotti.desktop.cd31e496910d', 'Other references')}
              </h4>
              <ul className="space-y-2">{references.map(row)}</ul>
            </div>
          )}
          {alternatives.length > 0 && (
            <div className="space-y-2 pt-2">
              <h4 className="text-sm font-semibold">
                {t('pegolotti.desktop.9ab92e862515', 'Alternatives allowed')}
              </h4>
              <ul className="space-y-2">{alternatives.map(row)}</ul>
            </div>
          )}
        </>
      )}
      {details.history.length > 0 && (
        <div className="space-y-2 border-t border-border pt-4">
          <h4 className="text-sm font-medium">
            {t('pegolotti.desktop.305a15b7985c', 'Old links')}
          </h4>
          <ul className="space-y-2">
            {details.history.map((link) => (
              <li className="text-xs text-muted-foreground" key={link.id}>
                {[
                  link.offerWhenLinked.name,
                  pegolottiSupplierName(link.supplierId, suppliers),
                  PEGOLOTTI_STORE_RELATIONSHIP_LABELS[storeLinkRelationship(link)],
                  link.endedAt && `Retiré le ${formatPegolottiDate(link.endedAt)}`
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </li>
            ))}
          </ul>
        </div>
      )}
      <PegolottiStoreProductMerges
        api={api.restaurantStore}
        profileId={profileId}
        productId={details.product.id}
        refreshKey={details}
        onSeparated={(updated) => onUpdated(updated, 'withdraw')}
      />
    </section>
  )
}
