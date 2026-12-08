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
import { createEasyCmdCartSelection } from './easycmd-cart-selection'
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
import { readConnectorLiveCatalogue } from './connector-live-catalogue-read'
import { createConnectorLiveReadProgress } from './connector-recipe-diagnostic'
import {
  createConnectorProgramFailureObserver,
  type ConnectorProgramSessionOptions
} from './connector-program-failure-observer'
import { hasConnectedConnectorPortal, releaseConnectorPortal } from './connector-portal-onboarding'
import {
  connectorLiveReadDeadline,
  ConnectorLiveReadBudgetExceeded
} from './connector-live-read-budget'
import type { VerifiedConnectorLiveCatalogue } from './connector-live-cart-catalogue'

type ActiveConnector = { signature: string; session: SupplierPortalSession }
export type SupplierConnectorRegistration = {
  canReplace: (id: PegolottiLiveSupplierId) => boolean
  register: (adapter: SupplierAdapter, replacing: boolean, documentRepair: boolean) => Promise<void>
}

export function createSupplierConnector(
  profileId: string,
  manifest: ConnectorDeliveryManifest,
  options?: ConnectorProgramSessionOptions,
  captureProtocolCart?: (cart: SupplierAdapter['cart']) => void
): { session: SupplierPortalSession; adapter: SupplierAdapter } {
  const id = connectorManifestId(manifest)
  if (manifest.version === 2) {
    const session = createOdooSupplierSession(profileId, id, manifest, options)
    return {
      session,
      adapter: createOdooSupplierAdapter(manifest, id, session, captureProtocolCart)
    }
  }
  if (manifest.version === 4) {
    const session = createEasyCmdSupplierSession(profileId, id, manifest, options)
    const adapter = createEasyCmdSupplierAdapter(
      id,
      manifest,
      session,
      manifest.orderDraft ? createEasyCmdCartSelection(profileId, id) : undefined
    )
    if (adapter.cart) {
      captureProtocolCart?.(adapter.cart)
    }
    return { session, adapter }
  }
  const session = createDeclarativeSupplierSession(profileId, id, manifest, options)
  return {
    session,
    adapter: createDeclarativeSupplierAdapter(id, manifest, session, captureProtocolCart)
  }
}

export async function verifySupplierConnectorLiveRead(
  profileId: string,
  manifest: PegolottiConnectorManifest,
  isCurrent: () => boolean,
  onVerifiedCatalogue?: (catalogue: VerifiedConnectorLiveCatalogue) => void
): Promise<PegolottiConnectorLiveReadProof> {
  const deadline = connectorLiveReadDeadline(manifest, Date.now())
  const assertCurrent = () => {
    if (Date.now() >= deadline) {
      throw new ConnectorLiveReadBudgetExceeded()
    }
    if (!isCurrent()) {
      throw new Error('La demande de connexion fournisseur a changé.')
    }
  }
  assertCurrent()
  const progress = createConnectorLiveReadProgress(manifest.origin)
  const programFailures = createConnectorProgramFailureObserver()
  const { session, adapter } = createSupplierConnector(profileId, manifest, {
    passive: true,
    onProgramFailure: programFailures.onProgramFailure,
    onReadRequest: progress.request
  })
  try {
    return await withConnectorLiveReadDeadline(
      deadline,
      () =>
        withPegolottiDatabaseAuthority(assertCurrent, async () => {
          const accountKey = await progress.read('account', () =>
            readVerifiedSupplierAccount(adapter)
          )
          assertCurrent()
          const catalogue = await progress.read('catalogue', () =>
            readConnectorLiveCatalogue(
              manifest,
              adapter,
              accountKey,
              assertCurrent,
              deadline,
              programFailures
            )
          )
          const cart = await progress.read('cart', async () => adapter.cart?.read(accountKey))
          assertCurrent()
          const orderRequirements = [
            ...new Map(
              (cart?.orderConditions ?? []).flatMap((condition) => {
                const rule = supplierOrderConditionRequirement(condition)
                return rule ? [[rule.id, rule] as const] : []
              })
            ).values()
          ]
          const capabilities = await readConnectorLiveCapabilities(
            manifest,
            adapter,
            accountKey,
            catalogue.products[0],
            assertCurrent,
            deadline,
            progress,
            catalogue.promotions
          )
          await progress.read('account', async () => {
            if ((await adapter.verifyAccount!()) !== accountKey) {
              throw new SupplierLoginRequired(
                'Le compte fournisseur a changé pendant la vérification.'
              )
            }
          })
          assertCurrent()
          if (catalogue.proof.complete) {
            onVerifiedCatalogue?.({
              profileId,
              manifest,
              accountKey,
              products: catalogue.products,
              assertCurrent
            })
          }
          assertCurrent()
          return {
            accountKey,
            ...capabilities,
            ...(orderRequirements.length && { orderRequirements }),
            catalogueRead: catalogue.proof,
            ...(adapter.cart && { cartRead: true as const })
          }
        }),
      progress.failure
    )
  } finally {
    session.close()
  }
}

export async function readVerifiedSupplierAccount(adapter: SupplierAdapter): Promise<string> {
  if (!adapter.verifyAccount) {
    throw new SupplierPortalContractError('La lecture du compte et du catalogue est indisponible.')
  }
  const account = await adapter.verifyAccount()
  if (!account) {
    throw new SupplierPortalContractError('Le compte fournisseur n’a pas été vérifié.')
  }
  return account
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
