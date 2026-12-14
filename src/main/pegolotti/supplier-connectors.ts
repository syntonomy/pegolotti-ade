import {
  readConnectorLiveCapabilities,
  withConnectorLiveReadDeadline
} from './connector-live-capability-read'
import { supplierOrderConditionRequirement } from '../../shared/pegolotti-supplier-order-requirements'
import { withPegolottiDatabaseAuthority } from './database-worker/pegolotti-database-authority'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import {
  readActivatedPegolottiConnectors,
  PegolottiConnectorActivationStore,
  type ActivatedPegolottiConnector
} from './database-worker/connector-storage-client'
import { connectorCatalogueVersion, connectorManifestId } from './connector-activation-record'
import { describeLayoutConnector } from './supplier-invoice-parser-profile'
import { connectorInvoiceLayout } from './odoo-invoice-layout'
import { SupplierLoginRequired, type SupplierAdapter } from './supplier-adapter'
import type { SupplierPortalSession } from './supplier-portal-session'
import type { SupplierConnectorReplacement } from './supplier-adapter-lifecycle'
import type { SupplierStoredCredential } from './supplier-credential-vault'
import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import type { PegolottiConnectorLiveReadProof } from '../../shared/pegolotti-connector-recipe-proof'
import { SupplierPortalContractError } from './supplier-failure-log'
import { readConnectorLiveCatalogue } from './connector-live-catalogue-read'
import { createConnectorLiveReadProgress } from './connector-recipe-diagnostic'
import { createConnectorProgramFailureObserver } from './connector-program-failure-observer'
import { hasConnectedConnectorPortal, releaseConnectorPortal } from './connector-portal-onboarding'
import {
  createConnectorLiveReadBudget,
  ConnectorLiveReadBudgetExceeded
} from './connector-live-read-budget'
import type { VerifiedConnectorLiveCatalogue } from './connector-live-cart-catalogue'
import { createSupplierConnector, type OrderDraftDiscarded } from './supplier-connector-factory'
import type { SupplierSignInRemembering } from './supplier-portal-session-options'
export { createSupplierConnector } from './supplier-connector-factory'

type ActiveConnector = { signature: string; session: SupplierPortalSession; origin: string }
export type SupplierConnectorRegistration = {
  canReplace: (id: PegolottiLiveSupplierId) => boolean
  register: (
    adapter: SupplierAdapter,
    replacing: boolean,
    replacement: SupplierConnectorReplacement
  ) => Promise<void>
}

export async function verifySupplierConnectorLiveRead(
  profileId: string,
  manifest: PegolottiConnectorManifest,
  isCurrent: () => boolean,
  onVerifiedCatalogue?: (catalogue: VerifiedConnectorLiveCatalogue) => void
): Promise<PegolottiConnectorLiveReadProof> {
  const budget = createConnectorLiveReadBudget(manifest, Date.now())
  const assertCurrent = () => {
    if (Date.now() >= budget.deadline()) {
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
    readDeadline: budget.ceiling,
    onProgramFailure: programFailures.onProgramFailure,
    onReadRequest: progress.request
  })
  try {
    return await withConnectorLiveReadDeadline(
      budget.deadline,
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
              budget,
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
            budget.deadline(),
            progress,
            catalogue.promotions,
            catalogue.products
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

export async function openPegolottiSupplierConnectors(
  profileId: string,
  directory: string,
  onOrderDraftDiscarded?: OrderDraftDiscarded,
  live?: {
    storedCredential?: (
      id: PegolottiLiveSupplierId,
      origin: string
    ) => Promise<SupplierStoredCredential | null>
    rememberSignIn?: (manifest: { origin: string; name: string }) => SupplierSignInRemembering
    onCookieRestoreFailure?: (id: PegolottiLiveSupplierId) => void
    allowsLoginChallenges?: (id: PegolottiLiveSupplierId) => boolean
  }
) {
  const { storedCredential, onCookieRestoreFailure, allowsLoginChallenges } = live ?? {}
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
    { id, manifest, revision = 0, catalogueRevision, documentRepair }: ActivatedPegolottiConnector,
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
      const created = createSupplierConnector(profileId, manifest, {
        storedCredential: storedCredential && (() => storedCredential(id, manifest.origin)),
        rememberSignIn: live?.rememberSignIn?.(manifest),
        onCookieRestoreFailure: onCookieRestoreFailure && (() => onCookieRestoreFailure(id)),
        allowsLoginChallenges: allowsLoginChallenges && (() => allowsLoginChallenges(id)),
        onOrderDraftDiscarded: onOrderDraftDiscarded
          ? (supplierId, account, order) => {
              const assertCurrent = () => {
                if (closed || active.get(id)?.session !== candidate) {
                  throw new Error('Le connecteur a changé pendant l’annulation du brouillon.')
                }
              }
              assertCurrent()
              return withPegolottiDatabaseAuthority(assertCurrent, () =>
                onOrderDraftDiscarded(supplierId, account, order)
              )
            }
          : undefined
      })
      candidate = created.session
      let adapter: SupplierAdapter = {
        ...created.adapter,
        catalogueSourceVersion: connectorCatalogueVersion(manifest, revision, catalogueRevision),
        ...(manifest.version !== 4 && {
          orderTerms: {
            requirements: manifest.orderRequirements ?? [],
            ...(manifest.deliveryTerms && { delivery: manifest.deliveryTerms })
          }
        })
      }
      adapter = {
        ...adapter,
        connector: describeLayoutConnector(adapter, connectorInvoiceLayout(manifest))
      }
      const assertCurrent = () => {
        if (closed || active.get(id) !== existing) {
          throw new Error('Le registre fournisseur a changé pendant son rattachement.')
        }
      }
      await withPegolottiDatabaseAuthority(assertCurrent, () =>
        apply?.register(adapter, Boolean(existing), {
          documentRepair: Boolean(documentRepair),
          catalogueKept: catalogueRevision !== undefined
        })
      )
      assertCurrent()
      sessions.add(candidate)
      active.set(id, { signature, session: candidate, origin: manifest.origin })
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
      takeOnboardingConnection,
      portalOrigin: (id: PegolottiLiveSupplierId) => active.get(id)?.origin ?? null
    }
  } catch (error) {
    close()
    throw error
  }
}
