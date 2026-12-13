import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import type { PegolottiConnectorLiveReadProof } from '../../shared/pegolotti-connector-recipe-proof'
import type { ConnectorDocumentRequirements } from './connector-observed-documents'
import {
  connectorObservedOrderRequirements,
  type ConnectorCapabilityEvidence
} from './connector-observed-capabilities'

export function connectorAuthoringCoverage(
  manifest: PegolottiConnectorManifest,
  evidence: readonly ConnectorCapabilityEvidence[],
  documents: ConnectorDocumentRequirements | undefined,
  live: PegolottiConnectorLiveReadProof,
  liveCart?: { restored: boolean }
) {
  const found = (capability: string) => evidence.find((entry) => entry.capability === capability)
  const catalogue = live.catalogueRead
  const requirements = connectorObservedOrderRequirements(evidence, live)
  const record = (
    capability: string,
    verified: boolean | undefined,
    source: string,
    reason: string
  ) => ({
    capability,
    state: verified ? 'verified' : ('not-discovered' as const),
    source,
    reason
  })
  return [
    record(
      'catalogue',
      catalogue?.complete,
      'native-live-read',
      'Toutes les pages déclarées ont été lues, dans le budget de la recette.'
    ),
    record(
      'prices',
      Boolean(catalogue?.products && catalogue.pricedProducts === catalogue.products),
      'native-live-read',
      'Prix et base fiscale du catalogue réellement lu.'
    ),
    record(
      'photos',
      Boolean(catalogue?.imageUrls),
      found('photos')?.source ?? 'native-live-read',
      'Une adresse image observée ne prouve pas encore son affichage ni sa taille.'
    ),
    record(
      'minQuantity',
      Boolean(catalogue?.minimums),
      found('minQuantity')?.source ?? 'native-live-read',
      'Minimums renvoyés par le lecteur réel, sans quantité par défaut inventée.'
    ),
    record(
      'quantityStep',
      Boolean(catalogue?.quantitySteps),
      found('quantityStep')?.source ?? 'native-live-read',
      'Pas renvoyés par le lecteur réel ; le minimum seul ne prouve pas le pas.'
    ),
    record(
      'stock',
      Boolean(catalogue?.stockEvidence),
      found('stock')?.source ?? 'native-live-read',
      'Preuves de stock présentes dans le résultat réel.'
    ),
    record(
      'cart',
      live.cartRead && liveCart?.restored,
      manifest.routes.cart ?? 'non-observé',
      liveCart?.restored
        ? 'Lecture et modification réelles vérifiées ; panier initial rétabli.'
        : 'Lecture réelle ; test réversible et restauration encore nécessaires.'
    ),
    record(
      'orders',
      Boolean(live.ordersRead),
      documents?.prestashop[0]?.historyPath ?? 'native-document-read',
      live.ordersRead
        ? `${live.ordersRead.listed} commandes lues, ${live.ordersRead.detailed} avec détails ; vérification échantillonnée.`
        : 'La recette du catalogue seule ne prouve pas les commandes.'
    ),
    documents?.invoiceUnavailableReason === 'disabled-by-supplier'
      ? {
          capability: 'invoices',
          state: 'unsupported',
          source: documents.prestashop[0]?.historyPath ?? 'native-document-read',
          reason: 'Le portail a explicitement désactivé les PDF pour ce compte.'
        }
      : record(
          'invoices',
          Boolean(live.invoicesRead),
          'native-document-read',
          live.invoicesRead
            ? `${live.invoicesRead.pdfsVerified} PDF réellement vérifiés ; les autres téléchargements restent à effectuer.`
            : 'Un PDF disponible doit être réellement vérifié.'
        ),
    (live.checkout?.reviewVerified
      ? record(
          'checkout',
          true,
          live.checkout.reviewPath ?? 'native-live-read',
          'Récapitulatif lu sur un panier admissible, sans validation finale ; panier initial rétabli.'
        )
      : found('checkout')) ??
      record(
        'checkout',
        false,
        'non-observé',
        'Distingue une condition actuellement bloquante d’une capacité absente.'
      ),
    requirements.length
      ? {
          ...record(
            'orderRequirements',
            true,
            live.orderRequirements?.length
              ? 'native-live-read'
              : (found('orderRequirements')?.source ?? 'non-observé'),
            'Conditions de commande vérifiées, avec leurs portées et sources distinctes.'
          ),
          requirements
        }
      : (found('orderRequirements') ??
        record(
          'orderRequirements',
          false,
          'non-observé',
          'Distingue une condition actuellement bloquante d’une capacité absente.'
        )),
    record(
      'promotions',
      Boolean(live.promotionsRead),
      'native-live-read',
      live.promotionsRead
        ? `${live.promotionsRead.products} références promotionnelles lues ; couverture ${live.promotionsRead.coverage}.`
        : 'Un prix différent ou une déclaration du manifeste ne prouve pas une promotion.'
    ),
    record(
      'offer',
      Boolean(live.offerRead),
      'native-live-read',
      'Le prix à jour est vérifié sur une référence réelle, sans en déduire une couverture complète.'
    )
  ]
}
