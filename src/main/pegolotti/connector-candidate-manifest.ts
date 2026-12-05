import type { AwaitableDatabaseMethods } from './database-worker/pegolotti-database-protocol'
import { isDeepStrictEqual } from 'node:util'
import {
  pegolottiConnectorManifestSchema,
  type PegolottiConnectorManifest
} from '../../shared/pegolotti-connector-manifest'
import type { PegolottiConnectorRejection } from '../../shared/pegolotti-maintenance-validation'
import type { PegolottiConnectorActivationStore } from './database-worker/connector-storage-client'
import type { ConnectorDeliveryManifest } from './connector-delivery-manifest'
import type { readPegolottiConnectorTaskRequest } from './connector-onboarding'

type ConnectorRequest = NonNullable<ReturnType<typeof readPegolottiConnectorTaskRequest>>

export function matchesCompletedConnectorRequest(
  source: ConnectorRequest | null,
  request: ConnectorRequest
): boolean {
  return (
    source?.status === 'completed' &&
    source.portal === request.portal &&
    source.origin === request.origin &&
    source.name === request.name &&
    source.requiresPortalPreview === request.requiresPortalPreview &&
    source.requiresCheckout === request.requiresCheckout &&
    isDeepStrictEqual(source.repair, request.repair)
  )
}

export function parseConnectorCandidateManifest(
  blob: string | null,
  request: ConnectorRequest
): PegolottiConnectorManifest | PegolottiConnectorRejection {
  if (blob === null) {
    return 'manifest-missing'
  }
  try {
    const parsed = pegolottiConnectorManifestSchema.safeParse(JSON.parse(blob))
    if (
      parsed.success &&
      parsed.data.name === request.name &&
      parsed.data.origin === request.origin
    ) {
      if (request.requiresPortalPreview && !parsed.data.portalPreview) {
        return 'portal-preview-missing'
      }
      if (request.requiresCheckout && !parsed.data.checkout) {
        return 'checkout-missing'
      }
      return parsed.data
    }
  } catch {
    // An invalid blob is a failed delivery, including files that are not plain JSON.
  }
  return 'manifest-invalid'
}

export async function inspectConnectorCandidateManifest(
  blob: string | null,
  request: ConnectorRequest,
  store: AwaitableDatabaseMethods<Pick<PegolottiConnectorActivationStore, 'activeDelivery'>>
): Promise<PegolottiConnectorManifest | PegolottiConnectorRejection> {
  const result = parseConnectorCandidateManifest(blob, request)
  if (!request.repair || typeof result === 'string') {
    return result
  }
  const active = await store.activeDelivery(request.repair.supplierId)
  if (!active || active.dispatchId !== request.repair.replacesDispatchId) {
    return 'replacement-stale'
  }
  return preservesConnectorRepairContract(active.manifest, result)
    ? result
    : 'repair-contract-changed'
}

function repairContract(manifest: PegolottiConnectorManifest) {
  const { version, orderSource, routes } = manifest
  const accountAndCart = {
    version,
    orderSource,
    account: routes.account,
    cart: routes.cart,
    checkout: manifest.checkout
  }
  if (manifest.version === 2) {
    return {
      ...accountAndCart,
      login: manifest.routes.login,
      cartAdd: manifest.routes.cartAdd,
      cartUpdate: manifest.routes.cartUpdate,
      variant: manifest.routes.variant
    }
  }
  return {
    ...accountAndCart,
    mode: manifest.mode,
    catalogueCoverage: manifest.catalogueCoverage,
    prestashopDocuments: manifest.prestashopDocuments,
    invoiceImport: manifest.invoiceImport?.mode ?? 'portal',
    promotions: manifest.promotions?.mode === 'catalogue' ? manifest.promotions : undefined,
    dispatchOffer: Boolean(manifest.dispatchOffer),
    login: manifest.loginPath,
    cartMutation: manifest.routes.cartMutation,
    prestashopCart: manifest.prestashopCart,
    canChangeVariant: manifest.cartVariants === undefined,
    cartWrites: manifest.cartWrites,
    accountProjection: [
      manifest.responses?.account,
      manifest.htmlDom?.account,
      manifest.htmlJson?.account,
      manifest.renderedNetwork?.account
    ],
    cartProjection: [manifest.responses?.cart, manifest.htmlDom?.cart, manifest.htmlJson?.cart]
  }
}

export function preservesConnectorRepairContract(
  before: ConnectorDeliveryManifest,
  after: ConnectorDeliveryManifest
) {
  if (before.version === 4 || after.version === 4) {
    return false
  }
  return (
    isDeepStrictEqual(repairContract(before), repairContract(after)) &&
    (before.version !== 1 ||
      !before.prestashopCatalogue ||
      (after.version === 1 && !!after.prestashopCatalogue)) &&
    (!before.portalPreview ||
      before.portalPreview.kind === 'unsupported' ||
      after.portalPreview?.kind === before.portalPreview.kind) &&
    (after.version === 2 ||
      ![
        after.routes.catalogue,
        after.routes.invoices,
        after.routes.invoicePdf,
        after.routes.orders
      ].some((path) => path !== undefined && /(?:^|\/)(?:cart|basket|panier)(?:\/|$)/i.test(path)))
  )
}
