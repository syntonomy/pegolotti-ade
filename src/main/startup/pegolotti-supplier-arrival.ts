import { isPegolottiConnectorId, type PegolottiSupplierId } from '../../shared/pegolotti'
import { runtimeBotChats } from '../bots/bot-chat-session'
import { delegatePegolottiInvoiceProgress } from '../pegolotti/pegolotti-invoice-delegation'
import { delegatePegolottiOrderReport } from '../pegolotti/pegolotti-order-delegation'
import {
  handOverSupplierArrival,
  type SupplierArrivalStep
} from '../pegolotti/supplier-arrival-handover'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { OrchestrationSessionCaller } from '../runtime/orchestration/addressing/orchestration-caller-identity'
import { resolveOrcaSessionParty } from '../runtime/orchestration/addressing/orchestration-party'
import { readActingSessionRecord } from '../runtime/rpc/orchestration/callers/orchestration-session-caller'
import { mainProcessState as state } from './main-process-state'
import {
  prepareInvoicesAssistant,
  prepareMainAssistant,
  prepareOrdersAssistant
} from './pegolotti-assistant-provisioning'
import { pegolottiConnectorStoreForProfile } from './pegolotti-connector-activation'
import { connectorInitialImportProgress } from './pegolotti-connector-workflow-overview'
import { publishPegolottiInvoiceDelegationRecorded } from './pegolotti-invoice-delegation-ipc'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'

const handled = new Set<string>()

const arrivalContext: Record<SupplierArrivalStep, (supplier: string) => string> = {
  orders: (supplier) =>
    `Arrivée du fournisseur ${supplier} : son connecteur est actif et son premier import est terminé. Pegolotti te confie le contrôle des commandes importées, sans attendre de demande du restaurateur. Indique aussi les lignes encore à rapprocher (a_rapprocher:true) ; l’Agent Produits les reprend dans Mon magasin.`,
  invoices: (supplier) =>
    `Arrivée du fournisseur ${supplier} : son connecteur est actif et ses commandes sont importées. Pegolotti te confie le suivi de ses factures, sans attendre de demande du restaurateur. D’après invoiceImport, précise d’où viendront les factures (portail, dossier « Factures reçues » surveillé ou e-mail) et, s’il n’existe aucun canal automatique, le seul geste à faire une fois par le restaurateur.`
}

async function mainAssistantCaller(
  runtime: OrcaRuntimeService,
  chatSessionId: string
): Promise<OrchestrationSessionCaller> {
  const { record, sessionId } = await readActingSessionRecord(
    runtime,
    chatSessionId,
    'orchestration.dispatch'
  )
  return {
    ...resolveOrcaSessionParty(sessionId, runtime.getOrchestrationDb()),
    sessionId,
    workspaceId: record.location.workspaceId
  }
}

async function handOverStep(
  runtime: OrcaRuntimeService,
  profileId: string,
  supplierId: Parameters<typeof delegatePegolottiOrderReport>[1]['supplierId'],
  step: SupplierArrivalStep,
  requestId: string,
  isCurrent: () => boolean
): Promise<void> {
  const service = getPegolottiServiceForProfile(profileId)
  const principal = await prepareMainAssistant()
  const specialist =
    step === 'orders'
      ? await prepareOrdersAssistant(profileId)
      : await prepareInvoicesAssistant(profileId)
  if (!isCurrent()) {
    throw new Error('Le profil Pegolotti a changé pendant l’arrivée du fournisseur.')
  }
  const chats = runtimeBotChats(runtime)
  const source = await chats.ensure(principal.id)
  await chats.ensure(specialist.id)
  const caller = await mainAssistantCaller(runtime, source)
  const scope = { runtime, profileId, isCurrentProfile: isCurrent }
  const request = {
    caller,
    requestId,
    supplierId,
    recipientBotId: specialist.id,
    context: arrivalContext[step](service.supplierName(supplierId))
  }
  if (step === 'orders') {
    await delegatePegolottiOrderReport(scope, request)
    return
  }
  await delegatePegolottiInvoiceProgress(
    {
      ...scope,
      hasSupplier: (id) => service.liveSupplierIds().includes(id),
      recordAssignment: async (assignment) => {
        if (await service.invoiceDelegations.record(supplierId, assignment)) {
          publishPegolottiInvoiceDelegationRecorded(profileId)
        }
      }
    },
    request
  )
}

/** Once a connector's first import is complete, hands its orders and then its invoices to their
 *  agents; Mon magasin follows the same supplier change through the Products Agent review. */
export function requestPegolottiSupplierArrival(
  profileId: string,
  supplierId: PegolottiSupplierId
): void {
  const runtime = state.runtime
  const profile = state.activeOrcaProfile
  if (
    !isPegolottiConnectorId(supplierId) ||
    !runtime?.bots.enabled() ||
    profile?.profile.id !== profileId
  ) {
    return
  }
  const isCurrent = () =>
    state.runtime === runtime && state.activeOrcaProfile === profile && runtime.bots.enabled()
  void handOverSupplierArrival(
    handled,
    { profileId, supplierId },
    {
      async readArrival() {
        const service = getPegolottiServiceForProfile(profileId)
        const active = await pegolottiConnectorStoreForProfile(profileId).activeDelivery(supplierId)
        if (!isCurrent() || !active?.verifiedAccountKey) {
          return null
        }
        const [page, records] = await Promise.all([
          service.commerce.list(supplierId, '', 0, 1),
          service.supplierRecords('suppliers')
        ])
        const supplier = records.suppliers.find(({ id }) => id === supplierId)
        const imported =
          connectorInitialImportProgress(page.state, supplier).status === 'complete' &&
          (await service.hasConnectedSupplierAccount(supplierId, active.verifiedAccountKey))
        return imported && isCurrent() ? { accountKey: active.verifiedAccountKey } : null
      },
      handOver: (step, requestId) =>
        handOverStep(runtime, profileId, supplierId, step, requestId, isCurrent)
    }
  ).catch((error: unknown) => {
    if (isCurrent()) {
      console.warn('[pegolotti] Arrivée du fournisseur non confiée aux agents.', error)
    }
  })
}
