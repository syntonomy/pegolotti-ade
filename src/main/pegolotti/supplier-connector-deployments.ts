import { withPegolottiDatabaseAuthority } from './database-worker/pegolotti-database-authority'
import { isPegolottiConnectorId, type PegolottiLiveSupplierId } from '../../shared/pegolotti'
import {
  PegolottiConnectorActivationStore,
  readActivatedPegolottiConnectors,
  type ActivatedPegolottiConnector
} from './database-worker/connector-storage-client'
import type { PegolottiService } from './index'
import type {
  openPegolottiSupplierConnectors,
  SupplierConnectorRegistration
} from './supplier-connectors'
import type { SupplierAdapter } from './supplier-adapter'
import { recentSupplierCollection } from './supplier-collection-retry'

const deploymentErrorLimit = 3

export function followSupplierConnectorDeployments(
  directory: string,
  connectors: Awaited<ReturnType<typeof openPegolottiSupplierConnectors>>,
  service: PegolottiService,
  onChange: (id: PegolottiLiveSupplierId) => void
) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let retryAt = 0
  let stopped = false
  let started = false
  let refreshing: Promise<void> | undefined
  let refreshRequested = false
  let registryReadFailures = 0
  const recoveringDocuments = new Set<PegolottiLiveSupplierId>()
  const settledRecoveries = new Set<string>()
  const recoveryFailures = new Map<string, number>()
  const store = new PegolottiConnectorActivationStore(directory)
  const canArchive = (id: PegolottiLiveSupplierId) =>
    !stopped && connectors.canDetach(id) && service.canArchiveSupplier(id)
  const retire = async (id: PegolottiLiveSupplierId, adapter: SupplierAdapter): Promise<void> => {
    const assertCurrent = () => {
      if (stopped || !connectors.canDetach(id)) {
        throw new Error('Ce connecteur est encore utilisé.')
      }
    }
    assertCurrent()
    await withPegolottiDatabaseAuthority(assertCurrent, () => service.archiveSupplier(adapter))
    assertCurrent()
    connectors.detach(id)
    onChange(id)
  }
  const retryDeployment = (at = Date.now() + 2_000) => {
    if (!stopped && (!timer || at < retryAt)) {
      clearTimeout(timer)
      retryAt = at
      timer = setTimeout(
        () => {
          timer = undefined
          void refresh().catch(() => {
            console.warn('[pegolotti] Le registre des connecteurs activés est indisponible.')
          })
        },
        Math.max(1, Math.min(2_147_000_000, at - Date.now()))
      )
      timer.unref()
    }
  }
  const resumeDocuments = ({ id, documentRecoveries }: ActivatedPegolottiConnector) => {
    if (recoveringDocuments.has(id)) {
      return
    }
    const pending = documentRecoveries?.find(
      ({ runId }) =>
        !settledRecoveries.has(runId) && (recoveryFailures.get(runId) ?? 0) < deploymentErrorLimit
    )
    if (!pending) {
      return
    }
    const { runId, operation } = pending
    recoveringDocuments.add(id)
    void service
      .resumeSupplierDocuments(id, runId, operation)
      .then((status) => {
        recoveryFailures.delete(runId)
        if (status === 'settled') {
          settledRecoveries.add(runId)
          retryDeployment()
        } else if (status === 'retry') {
          retryDeployment()
        } else if (status.kind === 'until') {
          retryDeployment(Date.parse(status.retryAt))
        }
      })
      .catch(() => {
        const failures = (recoveryFailures.get(runId) ?? 0) + 1
        recoveryFailures.set(runId, failures)
        if (failures === 1) {
          console.warn('[pegolotti] La reprise des documents fournisseur reste à vérifier.')
        }
        retryDeployment()
      })
      .finally(() => {
        recoveringDocuments.delete(id)
      })
  }
  const apply: SupplierConnectorRegistration = {
    canReplace: (id) => service.canReplaceSupplier(id),
    register: async (adapter, replacing, replacement) => {
      if (replacing) {
        await service.replaceSupplier(adapter, replacement)
      } else if (!(await service.registerSupplier(adapter))) {
        throw new Error('Le connecteur est déjà rattaché au service.')
      }
    }
  }
  const refreshCurrent = async () => {
    if (stopped) {
      return
    }
    clearTimeout(timer)
    timer = undefined
    let entries: ActivatedPegolottiConnector[]
    try {
      entries = await readActivatedPegolottiConnectors(directory)
      for (const { id, adapter } of await store.archived()) {
        if (stopped) {
          return
        }
        if (canArchive(id)) {
          await retire(id, adapter)
        }
      }
      registryReadFailures = 0
    } catch {
      registryReadFailures += 1
      if (registryReadFailures === 1) {
        console.warn('[pegolotti] Le registre des connecteurs activés est indisponible.')
      }
      if (registryReadFailures < deploymentErrorLimit) {
        retryDeployment()
      }
      return
    }
    for (const entry of entries) {
      if (stopped) {
        return
      }
      try {
        const repairingCatalogue =
          service.liveSupplierIds().includes(entry.id) &&
          (await service.commerce.state(entry.id)).partialReason === 'unrecognized-format'
        if (stopped) {
          return
        }
        const status = await connectors.attach(entry, apply)
        if (status === 'waiting') {
          retryDeployment()
          continue
        }
        if (status !== 'unchanged') {
          onChange(entry.id)
        }
        const refresh = isPegolottiConnectorId(entry.id)
        const resumeCatalogue = status === 'replaced' && repairingCatalogue
        // A restart only reconnects when a full collection finished recently; the schedule follows.
        const recentCollection = async () =>
          status === 'registered' &&
          recentSupplierCollection(
            await service.readSupplierRunHistory(entry.id, 20).catch(() => [])
          )
        if (
          !entry.documentRepair &&
          entry.verifiedAccountKey &&
          !(await service.hasConnectedSupplierAccount(entry.id, entry.verifiedAccountKey))
        ) {
          const recent = await recentCollection()
          await withPegolottiDatabaseAuthority(
            () => {
              if (stopped) {
                throw new Error('Le déploiement du connecteur a changé.')
              }
            },
            () =>
              service.restoreSupplierConnection(entry.id, {
                refresh: !recent,
                verifiedAccountKey: entry.verifiedAccountKey
              })
          )
        } else if (
          !entry.documentRepair &&
          connectors.takeOnboardingConnection(entry.manifest.origin)
        ) {
          void service.checkConnection(entry.id).catch(() => {
            console.warn('[pegolotti] Le premier relevé du nouveau fournisseur sera revérifié.')
          })
        } else if (
          !entry.documentRepair &&
          (status === 'registered' || status === 'replaced') &&
          (refresh || resumeCatalogue)
        ) {
          void (async () => {
            const recent = await recentCollection()
            await service.restoreSupplierConnection(entry.id, { refresh: refresh && !recent })
          })().catch(() => {
            console.warn('[pegolotti] La connexion du connecteur redéployé sera revérifiée.')
          })
        }
        resumeDocuments(entry)
      } catch {
        console.warn('[pegolotti] Ce connecteur sera rattaché au prochain démarrage.')
      }
    }
  }
  const refresh = (): Promise<void> => {
    if (refreshing) {
      refreshRequested = true
      return refreshing
    }
    const drain = async () => {
      do {
        refreshRequested = false
        await refreshCurrent()
      } while (refreshRequested && !stopped)
    }
    refreshing = drain().finally(() => {
      refreshing = undefined
    })
    return refreshing
  }
  const stop = () => {
    stopped = true
    clearTimeout(timer)
  }
  const start = async () => {
    if (!started) {
      started = true
      await refresh()
    }
  }
  return { start, refresh, stop, canArchive, retire }
}
