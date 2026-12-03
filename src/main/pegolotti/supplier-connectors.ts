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
import { describeSupplierConnector, type SupplierAdapter } from './supplier-adapter'
import type { SupplierPortalSession } from './supplier-portal-session'
import { hasConnectedConnectorPortal, releaseConnectorPortal } from './connector-portal-onboarding'

type ActiveConnector = { signature: string; session: SupplierPortalSession }
export type SupplierConnectorRegistration = {
  canReplace: (id: PegolottiLiveSupplierId) => boolean
  register: (adapter: SupplierAdapter, replacing: boolean, documentRepair: boolean) => Promise<void>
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
      let adapter: SupplierAdapter
      if (manifest.version === 2) {
        const session = createOdooSupplierSession(profileId, id, manifest)
        candidate = session
        adapter = createOdooSupplierAdapter(manifest, id, session)
      } else if (manifest.version === 4) {
        const session = createEasyCmdSupplierSession(profileId, id, manifest)
        candidate = session
        adapter = createEasyCmdSupplierAdapter(id, manifest, session)
      } else {
        const session = createDeclarativeSupplierSession(profileId, id, manifest)
        candidate = session
        adapter = createDeclarativeSupplierAdapter(id, manifest, session)
      }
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
