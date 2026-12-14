import { pegolottiCatalogueFormat } from '../../../../shared/pegolotti-product-measurements'
import { RefreshCw } from 'lucide-react'
import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useAppStore } from '@/store'
import type { PegolottiCatalogueProduct } from '../../../../shared/pegolotti-catalogue'
import type {
  PegolottiCatalogueLiveOffer as LiveOffer,
  PegolottiCatalogueLiveOfferRequest
} from '../../../../shared/pegolotti-catalogue-live-offer'
import { formatPegolottiDate } from './pegolotti-format'
import { PegolottiCataloguePrices } from './PegolottiCataloguePrices'
import {
  PegolottiOfferAvailability,
  PegolottiSupplierStockDetails
} from './PegolottiOfferAvailability'
import { useTranslate } from '@/i18n/use-translate'

type VerifiedOffer = Extract<LiveOffer, { status: 'verified' }>

const unavailable: Record<Exclude<LiveOffer['status'], 'verified'>, string> = {
  unavailable: 'La vérification en direct est indisponible pour cette référence.',
  'needs-login': 'Reconnecte ce fournisseur depuis Fournisseurs pour vérifier l’offre.',
  'not-verified': 'Le portail n’a pas permis de vérifier la référence exacte.',
  changed: 'La fiche ou son contexte a changé. Relance la vérification.',
  busy: 'Ce fournisseur est déjà en cours de relevé. Réessaie dans un instant.',
  'rate-limited': 'Le fournisseur limite les requêtes. Réessaie plus tard.'
}

function LiveOfferFacts({
  offer,
  stockInProduct
}: {
  offer: VerifiedOffer
  stockInProduct: boolean
}) {
  const t = useTranslate()
  const stock = offer.purchaseModeUnconfirmed
    ? t('pegolotti.catalogue.a526c6231fc2', 'Pickup or delivery mode to be confirmed')
    : offer.stockPacks === null
      ? 'Quantité livrable à confirmer'
      : `${offer.stockPacks.toLocaleString('fr-FR')} colis disponibles`
  return (
    <div className="space-y-1 border-l-2 border-border pl-3" role="status">
      <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
        <PegolottiCataloguePrices product={offer} />
        {!stockInProduct && (
          <PegolottiOfferAvailability
            availability={offer.availability}
            stockEvidence={offer.stockEvidence}
          />
        )}
      </div>
      {!stockInProduct && <PegolottiSupplierStockDetails stockEvidence={offer.stockEvidence} />}
      <p className="text-xs text-muted-foreground">
        {stock}
        {pegolottiCatalogueFormat(offer) && ` · ${pegolottiCatalogueFormat(offer)}`}
        {offer.packaging && ` · ${offer.packaging}`}
      </p>
      {(offer.fulfillment || offer.deliveryOn) && (
        <p className="text-xs text-muted-foreground">
          {offer.fulfillment === 'delivery'
            ? t('pegolotti.catalogue.1fbb01d4b2a4', 'Delivery')
            : offer.fulfillment === 'pickup'
              ? t('pegolotti.catalogue.423d6a94396a', 'Withdrawal')
              : t('pegolotti.catalogue.ea4c23996ba4', 'Stated date')}
          {offer.deliveryOn && ` · ${formatPegolottiDate(offer.deliveryOn)}`}
        </p>
      )}
      {offer.validThrough && (
        <p className="text-xs text-muted-foreground">
          {t('pegolotti.catalogue.2102cfd9bcd1', 'Valid until')}{' '}
          {formatPegolottiDate(offer.validThrough)}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        {t('pegolotti.catalogue.1ed4b30f9168', 'Verified on')}{' '}
        {formatPegolottiDate(offer.observedAt)}
      </p>
    </div>
  )
}

export function PegolottiCatalogueLiveOffer({
  supplierId,
  productId,
  read,
  onVerified
}: {
  supplierId: PegolottiCatalogueProduct['supplierId']
  productId: string
  read: (input: PegolottiCatalogueLiveOfferRequest) => Promise<LiveOffer>
  onVerified?: (offer: VerifiedOffer, profileId: string) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const profileId = useAppStore((state) => state.activeOrcaProfileId)
  const switching = useAppStore((state) => state.orcaProfileSwitching)
  const mounted = useMountedRef()
  const sequence = useRef(0)
  const [state, setState] = useState<{ profile: string; result?: LiveOffer }>()
  const current = state?.profile === profileId ? state : undefined
  if (!profileId || switching) {
    return null
  }
  const pending = current !== undefined && current.result === undefined

  async function verify(profile: string): Promise<void> {
    const request = ++sequence.current
    setState({ profile })
    const result = await read({ profileId: profile, supplierId, productId }).catch(
      (): LiveOffer => ({ status: 'not-verified' })
    )
    const scope = useAppStore.getState()
    if (
      mounted.current &&
      request === sequence.current &&
      !scope.orcaProfileSwitching &&
      scope.activeOrcaProfileId === profile
    ) {
      setState({ profile, result })
      if (result.status === 'verified') {
        onVerified?.(result, profile)
      }
    }
  }

  return (
    <div className="space-y-2">
      <Button
        size="sm"
        variant="outline"
        disabled={pending}
        aria-busy={pending}
        onClick={() => void verify(profileId)}
      >
        {pending ? <LoadingSpinner /> : <RefreshCw aria-hidden="true" />}
        {t('pegolotti.catalogue.46c3e9a5f4a6', 'Verify live offer')}
      </Button>
      {current?.result &&
        (current.result.status === 'verified' ? (
          <LiveOfferFacts offer={current.result} stockInProduct={onVerified !== undefined} />
        ) : (
          <p role="status" className="text-sm text-muted-foreground">
            {unavailable[current.result.status]}
          </p>
        ))}
    </div>
  )
}
