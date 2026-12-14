import type { AwaitableDatabaseMethods } from './database-worker/pegolotti-database-protocol'
import { isDeepStrictEqual } from 'node:util'
import {
  pegolottiConnectorManifestSchema,
  type PegolottiConnectorManifest
} from '../../shared/pegolotti-connector-manifest'
import type { PegolottiConnectorRejection } from '../../shared/pegolotti-maintenance-validation'
import type { PegolottiConnectorActivationStore } from './database-worker/connector-storage-client'
import type { ConnectorDeliveryManifest } from './connector-delivery-manifest'
import { pegolottiConnectorIdForOrigin } from './connector-activation-record'
import type { readPegolottiConnectorTaskRequest } from './connector-onboarding'
import { connectorRepairScopeAllows } from './connector-repair-scope'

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
  'invoiceLayout',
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
  'catalogueCursor',
  'invoiceId',
  'responses',
  'htmlJson',
  'htmlDom',
  'renderedNetwork',
  'cartVariants',
  'cartWrites',
  'prestashopCart',
  'orderEntry',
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
  'deliveryTerms',
  'minQuantity',
  'quantityStep',
  'imageUrl',
  'stockEvidence'
])

export function connectorManifestIssues(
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

export const connectorIdentityIssue = (field: 'name' | 'origin'): ConnectorManifestIssue => ({
  path: [field],
  code: 'task-identity-mismatch',
  message: 'Cette identité doit correspondre à la demande de connecteur.'
})

export const invalidConnectorManifestJson: ConnectorManifestIssue = {
  path: [],
  code: 'invalid-json',
  message: 'Le manifeste doit être un document JSON valide.'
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
      reportIssues?.(connectorManifestIssues(parsed.error.issues))
      return 'manifest-invalid'
    }
    if (parsed.data.name === request.name && parsed.data.origin === request.origin) {
      if (request.requiresPortalPreview && !parsed.data.portalPreview) {
        return 'portal-preview-missing'
      }
      return parsed.data
    }
    reportIssues?.(
      (['name', 'origin'] as const)
        .filter((field) => parsed.data[field] !== request[field])
        .map(connectorIdentityIssue)
    )
  } catch {
    reportIssues?.([invalidConnectorManifestJson])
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
  if (typeof result === 'string' || (!request.repair && !request.nextVersion)) {
    return result
  }
  const active = await store.activeDelivery(
    request.repair?.supplierId ?? pegolottiConnectorIdForOrigin(result.origin)
  )
  if (request.repair && active?.dispatchId !== request.repair.replacesDispatchId) {
    return 'replacement-stale'
  }
  // A next version keeps the routes, order source and imports that carts and drafts are pinned to.
  return !active ||
    (preservesConnectorRepairContract(active.manifest, result) &&
      connectorRepairScopeAllows(request.repair, active.manifest, result))
    ? result
    : 'repair-contract-changed'
}

export async function inspectConnectorAuthoringManifest(input: {
  blob: string
  request: ConnectorRequest
  store: AwaitableDatabaseMethods<Pick<PegolottiConnectorActivationStore, 'activeDelivery'>>
}) {
  let issues: ConnectorManifestIssue[] | undefined
  const manifest = await inspectConnectorCandidateManifest(
    input.blob,
    input.request,
    input.store,
    (found) => {
      issues = found
    }
  )
  if (typeof manifest !== 'string') {
    return { manifest }
  }
  const report = { code: manifest, issues, failurePhase: 'construire' as const }
  return { rejected: { success: false as const, report } }
}

function repairContract(manifest: PegolottiConnectorManifest) {
  const { version, orderSource, routes } = manifest
  const accountAndCart = {
    version,
    origin: manifest.origin,
    orderSource,
    account: routes.account,
    cart: routes.cart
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
    dispatchOffer: Boolean(manifest.dispatchOffer),
    login: manifest.loginPath,
    cartMutation: manifest.routes.cartMutation,
    prestashopCart: manifest.prestashopCart,
    orderEntry: manifest.orderEntry,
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
  const promotionLevel = (manifest: PegolottiConnectorManifest) =>
    manifest.version === 1 && manifest.promotions?.mode === 'catalogue'
      ? manifest.promotions.coverage === 'listed'
        ? 2
        : 1
      : 0
  return (
    isDeepStrictEqual(repairContract(before), repairContract(after)) &&
    promotionLevel(after) >= promotionLevel(before) &&
    (before.version !== 1 ||
      after.version !== 1 ||
      promotionLevel(after) === promotionLevel(before) ||
      isDeepStrictEqual(
        cataloguePromotionReadContract(before),
        cataloguePromotionReadContract(after)
      )) &&
    (before.checkout?.state !== 'supported' ||
      (after.checkout?.state === 'supported' &&
        (before.checkout.cartPath ?? before.routes.cart) ===
          (after.checkout.cartPath ?? after.routes.cart))) &&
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
