import type { AwaitableDatabaseMethods } from './database-worker/pegolotti-database-protocol'
import { isDeepStrictEqual } from 'node:util'
import {
  pegolottiConnectorManifestSchema,
  type PegolottiConnectorManifest
} from '../../shared/pegolotti-connector-manifest'
import type { PegolottiConnectorRejection } from '../../shared/pegolotti-maintenance-validation'
import type { PegolottiConnectorActivationStore } from './database-worker/connector-storage-client'
import type { ConnectorDeliveryManifest } from './connector-delivery-manifest'
import type { ConnectorRepair } from './connector-repair-task'
import type { readPegolottiConnectorTaskRequest } from './connector-onboarding'

type ConnectorRequest = NonNullable<ReturnType<typeof readPegolottiConnectorTaskRequest>>

export type ConnectorManifestIssue = {
  path: (string | number)[]
  code: string
  message: string
}

type ManifestIssueReporter = (issues: ConnectorManifestIssue[]) => void
const diagnosticFields = new Set([
  'version',
  'mode',
  'catalogueCoverage',
  'name',
  'origin',
  'loginPath',
  'routes',
  'account',
  'catalogue',
  'orders',
  'invoices',
  'invoicePdf',
  'cart',
  'cartMutation',
  'invoiceImport',
  'promotions',
  'dispatchOffer',
  'orderSource',
  'prestashopDocuments',
  'prestashopAccount',
  'prestashopCatalogue',
  'indexPath',
  'categoryPaths',
  'queryParameters',
  'catalogueCursor',
  'invoiceId',
  'responses',
  'htmlJson',
  'htmlDom',
  'renderedNetwork',
  'cartVariants',
  'cartWrites',
  'prestashopCart',
  'checkout',
  'recipe',
  'catalogueFirst',
  'catalogueNext',
  'writes',
  'promotionChecks',
  'dispatchOffers',
  'portalPreview',
  'programs',
  'source',
  'reads',
  'path',
  'queryParameters',
  'cartChange',
  'orderConditions',
  'programReads',
  'body',
  'contentType',
  'status',
  'orderRequirements',
  'minQuantity',
  'quantityStep',
  'imageUrl',
  'stockEvidence'
])

function manifestIssues(
  issues: readonly { path: PropertyKey[]; code: string; message: string }[]
): ConnectorManifestIssue[] {
  return issues.slice(0, 16).map((issue) => ({
    path: issue.path
      .slice(0, 8)
      .map((part) =>
        typeof part === 'number'
          ? part
          : typeof part === 'string' && diagnosticFields.has(part)
            ? part
            : '*'
      ),
    code: issue.code,
    message:
      issue.code === 'custom'
        ? issue.message.slice(0, 240)
        : 'Cette valeur doit respecter le schéma du contrat.'
  }))
}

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
  request: ConnectorRequest,
  reportIssues?: ManifestIssueReporter
): PegolottiConnectorManifest | PegolottiConnectorRejection {
  if (blob === null) {
    return 'manifest-missing'
  }
  try {
    const parsed = pegolottiConnectorManifestSchema.safeParse(JSON.parse(blob))
    if (!parsed.success) {
      reportIssues?.(manifestIssues(parsed.error.issues))
      return 'manifest-invalid'
    }
    if (parsed.data.name === request.name && parsed.data.origin === request.origin) {
      if (request.requiresPortalPreview && !parsed.data.portalPreview) {
        return 'portal-preview-missing'
      }
      if (request.requiresCheckout && !parsed.data.checkout) {
        return 'checkout-missing'
      }
      return parsed.data
    }
    reportIssues?.(
      (['name', 'origin'] as const)
        .filter((field) => parsed.data[field] !== request[field])
        .map((field) => ({
          path: [field],
          code: 'task-identity-mismatch',
          message: 'Cette identité doit correspondre à la demande de connecteur.'
        }))
    )
  } catch {
    reportIssues?.([
      { path: [], code: 'invalid-json', message: 'Le manifeste doit être un document JSON valide.' }
    ])
    // An invalid blob is a failed delivery, including files that are not plain JSON.
  }
  return 'manifest-invalid'
}

export async function inspectConnectorCandidateManifest(
  blob: string | null,
  request: ConnectorRequest,
  store: AwaitableDatabaseMethods<Pick<PegolottiConnectorActivationStore, 'activeDelivery'>>,
  reportIssues?: ManifestIssueReporter
): Promise<PegolottiConnectorManifest | PegolottiConnectorRejection> {
  const result = parseConnectorCandidateManifest(blob, request, reportIssues)
  if (!request.repair || typeof result === 'string') {
    return result
  }
  const active = await store.activeDelivery(request.repair.supplierId)
  if (!active || active.dispatchId !== request.repair.replacesDispatchId) {
    return 'replacement-stale'
  }
  return preservesConnectorRepairContract(active.manifest, result, request.repair.operation)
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
    prestashopAccount: manifest.prestashopAccount,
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
  after: ConnectorDeliveryManifest,
  operation?: ConnectorRepair['operation']
) {
  if (before.version === 4 || after.version === 4) {
    return false
  }
  return (
    (isDeepStrictEqual(repairContract(before), repairContract(after)) ||
      preservesCataloguePromotionAddition(before, after, operation)) &&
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

function cataloguePromotionReadContract(
  manifest: Extract<PegolottiConnectorManifest, { version: 1 }>
) {
  return {
    routes: manifest.routes,
    prestashopCatalogue: manifest.prestashopCatalogue,
    queryParameters: manifest.queryParameters,
    htmlDom: manifest.htmlDom,
    htmlJson: manifest.htmlJson,
    renderedNetwork: manifest.renderedNetwork,
    dispatchOffer: manifest.dispatchOffer,
    portalPreview: manifest.portalPreview,
    orderRequirements: manifest.orderRequirements,
    programReads: Object.fromEntries(
      Object.entries(manifest.programs ?? {}).map(([role, program]) => [role, program.reads])
    )
  }
}

function preservesCataloguePromotionAddition(
  before: PegolottiConnectorManifest,
  after: PegolottiConnectorManifest,
  operation: ConnectorRepair['operation'] | undefined
): boolean {
  return (
    (operation === 'catalogue' || operation === 'promotions') &&
    before.version === 1 &&
    after.version === 1 &&
    before.promotions?.mode !== 'catalogue' &&
    after.promotions?.mode === 'catalogue' &&
    isDeepStrictEqual(
      repairContract(before),
      repairContract({ ...after, promotions: before.promotions })
    ) &&
    isDeepStrictEqual(cataloguePromotionReadContract(before), cataloguePromotionReadContract(after))
  )
}
