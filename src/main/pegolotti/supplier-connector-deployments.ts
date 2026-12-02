import { isPegolottiConnectorId, type PegolottiLiveSupplierId } from '../../shared/pegolotti'
import {
  PegolottiConnectorActivationStore,
  readActivatedPegolottiConnectors,
  type ActivatedPegolottiConnector
} from './connector-activation-store'
import type { PegolottiService } from './index'
import type {
  openPegolottiSupplierConnectors,
  SupplierConnectorRegistration
} from './supplier-connectors'
import type { SupplierAdapter } from './supplier-adapter'

const deploymentErrorLimit = 3

export function followSupplierConnectorDeployments(
  directory: string,
  connectors: ReturnType<typeof openPegolottiSupplierConnectors>,
  service: PegolottiService,
  onChange: (id: PegolottiLiveSupplierId) => void
) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let retryAt = 0
  let stopped = false
  let started = false
  let registryReadFailures = 0
  const recoveringDocuments = new Set<PegolottiLiveSupplierId>()
  const settledRecoveries = new Set<string>()
  const recoveryFailures = new Map<string, number>()
  const store = new PegolottiConnectorActivationStore(directory)
  const canArchive = (id: PegolottiLiveSupplierId) =>
    connectors.canDetach(id) && service.canArchiveSupplier(id)
  const retire = (id: PegolottiLiveSupplierId, adapter: SupplierAdapter): void => {
    service.archiveSupplier(adapter)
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
          refresh()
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
    register: (adapter, replacing, documentRepair) => {
      if (replacing) {
        service.replaceSupplier(adapter, { documentRepair })
      } else if (!service.registerSupplier(adapter)) {
        throw new Error('Le connecteur est déjà rattaché au service.')
      }
    }
  }
  const refresh = () => {
    if (stopped) {
      return
    }
    clearTimeout(timer)
    timer = undefined
    let entries: ActivatedPegolottiConnector[]
    try {
      entries = readActivatedPegolottiConnectors(directory)
      for (const { id, adapter } of store.archived()) {
        if (canArchive(id)) {
          retire(id, adapter)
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
      try {
        const repairingCatalogue =
          service.liveSupplierIds().includes(entry.id) &&
          service.commerce.state(entry.id).partialReason === 'unrecognized-format'
        const status = connectors.attach(entry, apply)
        if (status === 'waiting') {
          retryDeployment()
          continue
        }
        if (status !== 'unchanged') {
          onChange(entry.id)
        }
        const refresh = isPegolottiConnectorId(entry.id)
        const resumeCatalogue = status === 'replaced' && repairingCatalogue
        if (!entry.documentRepair && connectors.takeOnboardingConnection(entry.manifest.origin)) {
          void service.checkConnection(entry.id).catch(() => {
            console.warn('[pegolotti] Le premier relevé du nouveau fournisseur sera revérifié.')
          })
        } else if (
          !entry.documentRepair &&
          (status === 'registered' || status === 'replaced') &&
          (refresh || resumeCatalogue)
        ) {
          void service.restoreSupplierConnection(entry.id, { refresh }).catch(() => {
            console.warn('[pegolotti] La connexion du connecteur redéployé sera revérifiée.')
          })
        }
        resumeDocuments(entry)
      } catch {
        console.warn('[pegolotti] Ce connecteur sera rattaché au prochain démarrage.')
      }
    }
  }
  const stop = () => {
    stopped = true
    clearTimeout(timer)
  }
  const start = () => {
    if (!started) {
      started = true
      refresh()
    }
  }
  return { start, refresh, stop, canArchive, retire }
}
