import {
  readConnectorLiveCapabilities,
  withConnectorLiveReadDeadline
} from './connector-live-capability-read'
import { supplierOrderConditionRequirement } from '../../shared/pegolotti-supplier-order-requirements'
import { withPegolottiDatabaseAuthority } from './database-worker/pegolotti-database-authority'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { createOdooSupplierAdapter } from './odoo-supplier-adapter'
import { createOdooSupplierSession } from './odoo-supplier-session'
import {
  readActivatedPegolottiConnectors,
  PegolottiConnectorActivationStore,
  type ActivatedPegolottiConnector
} from './database-worker/connector-storage-client'
import { connectorManifestId } from './connector-activation-record'
import { createDeclarativeSupplierAdapter } from './declarative-supplier-adapter'
import { createDeclarativeSupplierSession } from './declarative-supplier-session'
import { createEasyCmdSupplierAdapter } from './easycmd-supplier-adapter'
import { createEasyCmdSupplierSession } from './easycmd-supplier-session'
import {
  describeSupplierConnector,
  SupplierLoginRequired,
  type SupplierAdapter
} from './supplier-adapter'
import type { SupplierPortalSession } from './supplier-portal-session'
import type { ConnectorDeliveryManifest } from './connector-delivery-manifest'
import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import type { PegolottiConnectorLiveReadProof } from '../../shared/pegolotti-connector-recipe-proof'
import { SupplierPortalContractError } from './supplier-failure-log'
import { declarativeCatalogue } from './declarative-supplier-payloads'
import { hasConnectedConnectorPortal, releaseConnectorPortal } from './connector-portal-onboarding'

type ActiveConnector = { signature: string; session: SupplierPortalSession }
export type SupplierConnectorRegistration = {
  canReplace: (id: PegolottiLiveSupplierId) => boolean
  register: (adapter: SupplierAdapter, replacing: boolean, documentRepair: boolean) => Promise<void>
}

export function createSupplierConnector(
  profileId: string,
  manifest: ConnectorDeliveryManifest,
  options?: { passive?: true }
): { session: SupplierPortalSession; adapter: SupplierAdapter } {
  const id = connectorManifestId(manifest)
  if (manifest.version === 2) {
    const session = createOdooSupplierSession(profileId, id, manifest, options)
    return { session, adapter: createOdooSupplierAdapter(manifest, id, session) }
  }
  if (manifest.version === 4) {
    const session = createEasyCmdSupplierSession(profileId, id, manifest)
    return { session, adapter: createEasyCmdSupplierAdapter(id, manifest, session) }
  }
  const session = createDeclarativeSupplierSession(profileId, id, manifest, options)
  return { session, adapter: createDeclarativeSupplierAdapter(id, manifest, session) }
}

export async function verifySupplierConnectorLiveRead(
  profileId: string,
  manifest: PegolottiConnectorManifest,
  isCurrent: () => boolean
): Promise<PegolottiConnectorLiveReadProof> {
  const deadline = Date.now() + 90_000
  const assertCurrent = () => {
    if (Date.now() >= deadline) {
      throw new SupplierPortalContractError(
        'La recette réelle du fournisseur a dépassé son budget.'
      )
    }
    if (!isCurrent()) {
      throw new Error('La demande de connexion fournisseur a changé.')
    }
  }
  assertCurrent()
  const { session, adapter } = createSupplierConnector(profileId, manifest, { passive: true })
  try {
    return await withConnectorLiveReadDeadline(deadline, () =>
      withPegolottiDatabaseAuthority(assertCurrent, async () => {
        if (!adapter.verifyAccount || !adapter.catalogue) {
          throw new SupplierPortalContractError(
            'La lecture du compte et du catalogue est indisponible.'
          )
        }
        const accountKey = await adapter.verifyAccount()
        assertCurrent()
        if (!accountKey) {
          throw new SupplierPortalContractError('Le compte fournisseur n’a pas été vérifié.')
        }
        let catalogue = await adapter.catalogue(accountKey, null)
        assertCurrent()
        const partialReadOnly =
          manifest.version === 1 &&
          manifest.mode === 'catalogue-read-only' &&
          manifest.catalogueCoverage === 'partial'
        if (catalogue.incomplete && !partialReadOnly) {
          throw new SupplierPortalContractError('La première page du catalogue est incomplète.')
        }
        if (
          partialReadOnly &&
          !catalogue.products.some(
            (product) =>
              declarativeCatalogue.shape.products.element.safeParse(product).success &&
              typeof product.amountCents === 'number' &&
              Number.isSafeInteger(product.amountCents) &&
              product.amountCents >= 0 &&
              (product.taxBasis === 'HT' || product.taxBasis === 'TTC')
          )
        ) {
          throw new SupplierPortalContractError(
            'Aucun article identifiable avec un prix exploitable n’a été vérifié.'
          )
        }
        const products = new Map(catalogue.products.map((product) => [product.id, product]))
        const cursors = new Set<string>()
        let pages = 1
        let incomplete = Boolean(catalogue.incomplete)
        while (catalogue.nextCursor !== null && !partialReadOnly) {
          const cursor = catalogue.nextCursor
          if (cursors.has(cursor) || pages >= 200 || Date.now() > deadline) {
            throw new SupplierPortalContractError(
              'Le catalogue dépasse la recette réelle bornée ou répète son point de reprise.'
            )
          }
          cursors.add(cursor)
          assertCurrent()
          catalogue = await adapter.catalogue(accountKey, cursor)
          assertCurrent()
          pages++
          incomplete ||= Boolean(catalogue.incomplete)
          for (const product of catalogue.products) {
            products.set(product.id, product)
          }
          if (products.size > 20_000 || catalogue.incomplete) {
            throw new SupplierPortalContractError(
              'Le catalogue réel ne confirme pas sa couverture complète.'
            )
          }
        }
        const cart = await adapter.cart?.read(accountKey)
        assertCurrent()
        const orderRequirements = [
          ...new Map(
            (cart?.orderConditions ?? []).flatMap((condition) => {
              const rule = supplierOrderConditionRequirement(condition)
              return rule ? [[rule.id, rule] as const] : []
            })
          ).values()
        ]
        if (
          !partialReadOnly &&
          (products.size === 0 ||
            [...products.values()].some(
              (product) => product.amountCents == null || product.taxBasis == null
            ))
        ) {
          throw new SupplierPortalContractError(
            'Le catalogue réel ne confirme pas le prix et la base fiscale de chaque référence.'
          )
        }
        const capabilities = await readConnectorLiveCapabilities(
          manifest,
          adapter,
          accountKey,
          [...products.values()][0],
          assertCurrent,
          deadline
        )
        if ((await adapter.verifyAccount()) !== accountKey) {
          throw new SupplierLoginRequired('Le compte fournisseur a changé pendant la vérification.')
        }
        assertCurrent()
        const observed = [...products.values()]
        return {
          accountKey,
          ...capabilities,
          ...(orderRequirements.length && { orderRequirements }),
          catalogueRead: {
            complete: !incomplete && catalogue.nextCursor === null,
            pages,
            products: products.size,
            pricedProducts: observed.filter(
              (product) => product.amountCents != null && product.taxBasis != null
            ).length,
            imageUrls: observed.filter((product) => product.imageUrl != null).length,
            minimums: observed.filter((product) => product.minQuantity != null).length,
            quantitySteps: observed.filter((product) => product.quantityStep != null).length,
            stockEvidence: observed.filter((product) => product.stockEvidence != null).length
          },
          ...(adapter.cart && { cartRead: true as const })
        }
      })
    )
  } finally {
    session.close()
  }
}

export async function openPegolottiSupplierConnectors(profileId: string, directory: string) {
  const manifestEntries = await readActivatedPegolottiConnectors(directory)
  const historical = await new PegolottiConnectorActivationStore(directory).archived()
  const sessions = new Set<{ close: () => void }>()
  const active = new Map<PegolottiLiveSupplierId, ActiveConnector>()
  const adapters: SupplierAdapter[] = []
  let closed = false
  const close = (): void => {
    closed = true
    for (const session of sessions) {
      session.close()
    }
    sessions.clear()
  }
  const attach = async (
    { id, manifest, revision = 0, documentRepair }: ActivatedPegolottiConnector,
    apply?: SupplierConnectorRegistration
  ): Promise<'unchanged' | 'waiting' | 'registered' | 'replaced'> => {
    if (closed || id !== connectorManifestId(manifest)) {
      throw new Error('Le fournisseur n’est pas disponible dans ce registre.')
    }
    const signature = JSON.stringify([revision, manifest])
    const existing = active.get(id)
    if (existing?.signature === signature) {
      return 'unchanged'
    }
    if (existing && (existing.session.isBusy() || (apply && !apply.canReplace(id)))) {
      return 'waiting'
    }
    let candidate: SupplierPortalSession | undefined
    try {
      const created = createSupplierConnector(profileId, manifest)
      candidate = created.session
      let adapter = created.adapter
      adapter = {
        ...adapter,
        connector: describeSupplierConnector(adapter),
        catalogueSourceVersion: manifest.version + 2 * revision
      }
      const assertCurrent = () => {
        if (closed || active.get(id) !== existing) {
          throw new Error('Le registre fournisseur a changé pendant son rattachement.')
        }
      }
      await withPegolottiDatabaseAuthority(assertCurrent, () =>
        apply?.register(adapter, Boolean(existing), Boolean(documentRepair))
      )
      assertCurrent()
      sessions.add(candidate)
      active.set(id, { signature, session: candidate })
      if (existing) {
        adapters[adapters.findIndex((entry) => entry.id === id)] = adapter
        sessions.delete(existing.session)
        existing.session.close()
        return 'replaced'
      }
      adapters.push(adapter)
      return 'registered'
    } catch (error) {
      candidate?.close()
      existing?.session.restoreBrowserPolicy()
      throw error
    }
  }
  const canDetach = (id: PegolottiLiveSupplierId): boolean =>
    !closed && active.has(id) && !active.get(id)?.session.isBusy()
  const takeOnboardingConnection = (origin: string): boolean => {
    if (!hasConnectedConnectorPortal(profileId, origin)) {
      return false
    }
    releaseConnectorPortal(profileId, origin)
    return true
  }
  const detach = (id: PegolottiLiveSupplierId): void => {
    const existing = active.get(id)
    if (!existing || !canDetach(id)) {
      throw new Error('Le connecteur est encore utilisé.')
    }
    active.delete(id)
    sessions.delete(existing.session)
    adapters.splice(
      adapters.findIndex((entry) => entry.id === id),
      1
    )
    existing.session.close()
  }
  try {
    for (const entry of manifestEntries) {
      await attach(entry)
    }
    return {
      adapters: [
        ...adapters,
        ...historical.map(({ adapter }) => adapter)
      ] as readonly SupplierAdapter[],
      close,
      attach,
      canDetach,
      detach,
      takeOnboardingConnection
    }
  } catch (error) {
    close()
    throw error
  }
}
