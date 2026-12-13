import { createHash } from 'node:crypto'
import {
  pegolottiEasyCmdSupplierManifestSchema,
  type PegolottiEasyCmdSupplierManifest
} from '../../shared/pegolotti-connector-manifest'
import type { PegolottiEasyCmdPortalProof } from '../../shared/pegolotti-connector-recipe-proof'
import type { createConnectorPortalDiscovery } from './connector-portal-discovery'
import type { ConnectorLiveCartProbe } from './connector-live-cart-probe'
import type { ActiveConnectorDelivery } from './connector-activation-record'
import type { ConnectorInvoiceEvidence } from './connector-portal-invoices'
import type { PegolottiConnectorReceipt } from '../../shared/pegolotti-maintenance-validation'
import { CONNECTOR_PORTAL_PROOF_REUSE_MS } from './connector-workflow-portal-proof'

export type EasyCmdActivationDiscovery = Pick<
  ReturnType<typeof createConnectorPortalDiscovery>,
  | 'origin'
  | 'verifyEasyCmdAccount'
  | 'readEvidence'
  | 'readCatalogue'
  | 'readOrderEvidence'
  | 'readInvoiceEvidence'
  | 'verifyEasyCmdOrderDraft'
>

export function easyCmdActivationKey(taskId: string): string {
  return `bundled:${taskId}`
}

export function easyCmdActivationVersion({
  version,
  protocol,
  name,
  origin,
  documents,
  orderDraft
}: PegolottiEasyCmdSupplierManifest): string {
  const invoices = documents?.invoices
  return createHash('sha256')
    .update(
      JSON.stringify([
        version,
        protocol,
        name,
        origin,
        ...(documents
          ? [
              documents.orderDetails === true,
              invoices ? [invoices.listPath, invoices.pdfPath, invoices.idParameter] : null
            ]
          : []),
        ...(orderDraft ? ['order-draft'] : [])
      ])
    )
    .digest('hex')
}

export type EasyCmdCartProbe = ConnectorLiveCartProbe & { verifiedAt?: number }

/** Identifies the code that wrote to the real cart; an unknown build never reuses a proof. */
export function easyCmdCartProbeBuild(): string | null {
  const commit = typeof ORCA_BUILD_COMMIT === 'string' ? ORCA_BUILD_COMMIT : ''
  return /^[a-f0-9]{12,64}$/.test(commit) ? commit : null
}

/** Reuses a recent restored probe of the active Easy CMD connector made by this build on the same account. */
export async function reusableEasyCmdCartProof(
  readReceipt: (dispatchId: string) => Promise<PegolottiConnectorReceipt | null>,
  active: ActiveConnectorDelivery,
  manifest: PegolottiEasyCmdSupplierManifest,
  accountKey: string,
  { build, now }: { build: string | null; now: number }
): Promise<EasyCmdCartProbe | null> {
  if (
    !build ||
    active.manifest.version !== 4 ||
    !active.manifest.orderDraft ||
    !manifest.orderDraft ||
    active.manifest.origin !== manifest.origin ||
    active.verifiedAccountKey !== accountKey
  ) {
    return null
  }
  const receipt = await readReceipt(active.dispatchId)
  const proof = receipt?.status === 'activated' ? receipt.portalProof : undefined
  const cart = proof?.accountKey === accountKey ? proof.orderDraft?.cart : undefined
  const verifiedAt = cart?.verifiedAt
  return cart?.restored &&
    cart.build === build &&
    verifiedAt !== undefined &&
    verifiedAt <= now &&
    now - verifiedAt <= CONNECTOR_PORTAL_PROOF_REUSE_MS
    ? { operations: [...cart.operations], restored: true, accountKey, verifiedAt }
    : null
}

/** Names why no invoice PDF was found, only when every order and invoice probe answered. */
export function easyCmdInvoiceChannel(
  evidence: ConnectorInvoiceEvidence | null
): 'no-section-found' | 'links-without-pdf' | undefined {
  if (!evidence?.status || evidence.source || evidence.failedOrderProbes.length) {
    return undefined
  }
  if (!evidence.listings.length && !evidence.detailLinks) {
    return 'no-section-found'
  }
  return evidence.pdfLessInvoiceLinks &&
    evidence.pdfLessInvoiceLinks === evidence.failedInvoiceProbes
    ? 'links-without-pdf'
    : undefined
}

export async function verifyEasyCmdActivation(
  request: { name: string; origin: string },
  discovery: EasyCmdActivationDiscovery,
  isCurrent: () => boolean,
  testCart: (
    manifest: PegolottiEasyCmdSupplierManifest,
    accountKey: string
  ) => Promise<EasyCmdCartProbe>
): Promise<{
  manifest: PegolottiEasyCmdSupplierManifest
  proof: PegolottiEasyCmdPortalProof
} | null> {
  const manifest = pegolottiEasyCmdSupplierManifestSchema.safeParse({
    version: 4,
    protocol: 'easycmd',
    name: request.name,
    origin: request.origin
  })
  if (!manifest.success || discovery.origin !== request.origin || !isCurrent()) {
    return null
  }
  const evidence = await discovery.readEvidence(undefined, isCurrent)
  if (evidence.catalogueProtocol !== 'easycmd') {
    return null
  }
  const accountKey = await discovery.verifyEasyCmdAccount(isCurrent)
  if (!isCurrent()) {
    return null
  }
  const draft = await discovery.verifyEasyCmdOrderDraft(isCurrent)
  if (!isCurrent() || draft.accountKey !== accountKey) {
    return null
  }
  const families = await discovery.readCatalogue({ scope: 'familles' }, isCurrent)
  for (const family of families.rows.slice(0, 3)) {
    const subfamilies = await discovery.readCatalogue(
      { scope: 'sous-familles', id: family.id },
      isCurrent
    )
    const articleGroups = subfamilies.rows.length ? subfamilies.rows.slice(0, 3) : [family]
    for (const group of articleGroups) {
      const articles = await discovery.readCatalogue({ scope: 'articles', id: group.id }, isCurrent)
      if (articles.rows.some((row) => 'priceHt' in row && row.id && row.label)) {
        const [pending, validated] = await Promise.all([
          discovery.readOrderEvidence('pending', isCurrent).catch(() => null),
          discovery.readOrderEvidence('validated', isCurrent).catch(() => null)
        ])
        const invoices = await discovery.readInvoiceEvidence(isCurrent).catch(() => null)
        const verifiedAccountKey = await discovery.verifyEasyCmdAccount(isCurrent)
        if (!isCurrent() || verifiedAccountKey !== accountKey) {
          return null
        }
        const orderDetails = Boolean(pending?.details?.orderLines || validated?.details?.orderLines)
        const invoiceSource = invoices?.source
        const invoiceChannel = easyCmdInvoiceChannel(invoices)
        const documents =
          orderDetails || invoiceSource || invoiceChannel
            ? {
                ...(orderDetails && { orderDetails: true as const }),
                ...(invoiceSource && { invoices: invoiceSource }),
                ...(invoiceChannel && { invoiceChannel })
              }
            : undefined
        const verified = pegolottiEasyCmdSupplierManifestSchema.safeParse({
          ...manifest.data,
          orderDraft: true,
          ...(documents && { documents })
        })
        if (!verified.success) {
          return null
        }
        const cart = await testCart(verified.data, accountKey)
        if (!isCurrent() || !cart.restored || cart.accountKey !== accountKey) {
          return null
        }
        const build = easyCmdCartProbeBuild()
        return {
          manifest: verified.data,
          proof: {
            source: 'portal',
            protocol: 'easycmd',
            accountKey,
            session: 'verified',
            catalogue: 'sample-verified',
            orderEntry: 'editable-draft',
            orderDraft: {
              source: draft.source,
              form: draft.form,
              routes: draft.routes,
              cart: {
                operations: cart.operations,
                restored: true,
                verifiedAt: cart.verifiedAt ?? Date.now(),
                ...(build && { build })
              }
            }
          }
        }
      }
    }
  }
  return null
}
