import { isPegolottiAssistantPermissionMode } from '../../shared/bots/pegolotti-assistant-permissions'
import { randomUUID } from 'node:crypto'
import type { Bot } from '../../shared/bot-types'
import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
import { PEGOLOTTI_PRODUCTS_TEMPLATE } from '../../shared/bots/bot-template-catalog/pegolotti'
import { hasPegolottiSupplierReadAccess } from '../../shared/bots/pegolotti-supplier-access'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { requireStructuredHost, startBotSession } from '../bots/bot-chat-session'
import { watchBotTurnEnds } from '../bots/bot-run-turn-watch'
import {
  ExistingPegolottiProductProposal,
  savePegolottiProductProposal
} from '../bots/pegolotti-product-proposals'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { PegolottiService } from '../pegolotti'
import { createPegolottiOrderCaseReview } from '../pegolotti/pegolotti-order-case-review'
import type { SupplierOrderCatalogueReviewSession } from '../pegolotti/supplier-order-catalogue-case-delivery'
import type { SupplierOrderCatalogueCaseResult } from '../pegolotti/supplier-order-catalogue-case-results'
import {
  OrderCatalogueProposalRefused,
  validateOrderCatalogueProposalOffers
} from '../pegolotti/order-catalogue-publication-refusal'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { mainProcessState as state } from './main-process-state'
import {
  pegolottiCodexProductCaseTool,
  type PegolottiProductCaseConclusionHandler
} from './pegolotti-codex-product-case-tool'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'
import {
  publishPegolottiOrderCaseProgress,
  watchPegolottiProductReviewActivity
} from './pegolotti-product-review-activity'

function isCurrent(runtime: OrcaRuntimeService, profileId: string): boolean {
  return state.runtime === runtime && state.activeOrcaProfile?.profile.id === profileId
}

function createReview(
  runtime: OrcaRuntimeService,
  profileId: string,
  service: PegolottiService,
  host: StructuredAgentSessionHost,
  destination: SupplierOrderCatalogueReviewSession
) {
  const cases = service.orderCatalogueCases
  return createPegolottiOrderCaseReview({
    profileId,
    isCurrentProfile: () => isCurrent(runtime, profileId),
    cases,
    host,
    activeManagedSession: () => destination,
    listBots: () => runtime.bots.list(),
    hasSupplier: (id) => service.liveSupplierIds().includes(id),
    readNativeSession: (id) => host.deps.store.getRecord(id),
    async verifyNativeProposal({ botId }, proposal) {
      const item = await runtime.botItems.store().get(proposal.proposalUid)
      return item?.ownerBotId === botId && item.version >= proposal.nativeItemVersion
    }
  })
}

export function pegolottiRuntimeProductCaseTool(runtime: OrcaRuntimeService) {
  return pegolottiCodexProductCaseTool(async (origin) => {
    const profileId = state.activeOrcaProfile?.profile.id
    const host = getStructuredAgentSessionHost()
    const bot = botOfHomeWorkspace(runtime.bots.list(), origin.workspaceId)
    if (
      !profileId ||
      !host ||
      !isCurrent(runtime, profileId) ||
      bot?.templateId !== PEGOLOTTI_PRODUCTS_TEMPLATE ||
      bot.agent !== 'codex' ||
      !isPegolottiAssistantPermissionMode(bot.permissionMode) ||
      bot.paused ||
      bot.chatSessionId === origin.sessionId
    ) {
      return undefined
    }
    const service = getPegolottiServiceForProfile(profileId)
    if (
      !(await service.orderCatalogueCases.ownsReviewSession(
        bot.id,
        origin.workspaceId,
        origin.sessionId
      ))
    ) {
      return undefined
    }
    const review = createReview(runtime, profileId, service, host, { ...origin, botId: bot.id })
    const canRead = (id: PegolottiLiveSupplierId) => {
      const current = botOfHomeWorkspace(runtime.bots.list(), origin.workspaceId)
      return (
        isCurrent(runtime, profileId) &&
        current?.id === bot.id &&
        current.templateId === PEGOLOTTI_PRODUCTS_TEMPLATE &&
        current.agent === 'codex' &&
        isPegolottiAssistantPermissionMode(current.permissionMode) &&
        !current.paused &&
        hasPegolottiSupplierReadAccess(current, id)
      )
    }

    const conclude: PegolottiProductCaseConclusionHandler['conclude'] = async (
      { outcome, ...ref },
      call
    ) => {
      const chosen = await review.readForCall(ref, call)
      if (!chosen || !canRead(ref.supplierId)) {
        return { success: false, text: 'Ce dossier a changé ou son tour n’est plus actif.' }
      }
      if (!(await review.recordPublicationAttempt(chosen.destination, call))) {
        return { success: false, text: 'Cette tentative de conclusion n’est plus disponible.' }
      }
      const refuse = async (refusal: OrderCatalogueProposalRefused['refusal']) => {
        await review.recordPublicationAttempt(chosen.destination, call, refusal)
        return { success: false as const, text: JSON.stringify(refusal) }
      }
      let result: SupplierOrderCatalogueCaseResult
      if (outcome.kind === 'proposal') {
        const { articleId, candidates } = chosen.evidence
        if (!articleId) {
          return {
            success: false,
            text: 'Ce dossier n’a pas encore d’article dans Mon magasin. Indique le motif dans une conclusion de preuves insuffisantes.'
          }
        }
        const refusal = validateOrderCatalogueProposalOffers(
          ref.supplierId,
          candidates,
          outcome.offers
        )
        if (refusal) {
          return refuse(refusal)
        }
        const mayWrite = async (id: PegolottiLiveSupplierId) =>
          !call.signal.aborted &&
          canRead(id) &&
          (await service.orderCatalogueCases.isCurrentDelivery(ref, chosen.destination.operationId))
        try {
          const saved = await savePegolottiProductProposal(
            {
              botId: bot.id,
              chatId: origin.sessionId,
              items: runtime.botItems.store(),
              service,
              canRead: (id) => !call.signal.aborted && canRead(id),
              protectExistingProposal:
                chosen.destination.retryOf !== undefined ||
                chosen.evidence.previousWorkRevision !== null,
              beforeProposalWrite: async () => {
                if (!(await mayWrite(ref.supplierId))) {
                  throw new Error('Le tour ou ses autorisations ont changé.')
                }
                const current = await service.orderCatalogueCases.read(ref)
                if (current?.articleId !== articleId) {
                  throw new Error('L’article de ce dossier a changé.')
                }
                const refusal = validateOrderCatalogueProposalOffers(
                  ref.supplierId,
                  current.candidates,
                  outcome.offers
                )
                if (refusal) {
                  throw new OrderCatalogueProposalRefused(refusal)
                }
              },
              changed: () => runtime.botItems.changed([bot.id])
            },
            { article: articleId, offres: outcome.offers }
          )
          if (!saved.publication) {
            return { success: false, text: 'La publication de la tâche reste à confirmer.' }
          }
          const { uid, revision, nativeItemVersion } = saved.publication
          result = {
            kind: 'proposal',
            proposalUid: uid,
            proposalRevision: revision,
            nativeItemVersion
          }
        } catch (error) {
          if (error instanceof OrderCatalogueProposalRefused) {
            return refuse(error.refusal)
          }
          if (error instanceof ExistingPegolottiProductProposal) {
            return { success: false, text: error.message }
          }
          return { success: false, text: 'La référence ou la tâche a changé. Relis le dossier.' }
        }
      } else {
        result = outcome
      }
      const outcomeReceipt = await review.recordForCall(ref, call, result)
      return 'receipt' in outcomeReceipt
        ? { success: true, text: JSON.stringify(outcomeReceipt.receipt) }
        : { success: false, text: 'Le résultat de ce dossier reste à confirmer.' }
    }
    return {
      conclude,
      async recordValidationVeto(ref, call) {
        const chosen = await review.readForCall(ref, call)
        return Boolean(
          chosen &&
          canRead(ref.supplierId) &&
          (await review.recordPublicationAttempt(chosen.destination, call, {
            kind: 'refused-before-publication',
            stage: 'invalid-conclusion-arguments'
          }))
        )
      }
    }
  })
}

export async function runPegolottiProductOrderCase(
  runtime: OrcaRuntimeService,
  profileId: string,
  service: PegolottiService,
  bot: Bot,
  suppliers: readonly PegolottiLiveSupplierId[],
  retryAfter: string | null = null
): Promise<{ handled: boolean; more: boolean; retryAfter: string | null }> {
  const publish = async () => {
    if (isCurrent(runtime, profileId)) {
      const current = runtime.bots.list().find(({ id }) => id === bot.id)
      const scope = current
        ? suppliers.filter((id) => hasPegolottiSupplierReadAccess(current, id))
        : []
      publishPegolottiOrderCaseProgress(
        profileId,
        await service.orderCatalogueCases.progress(bot.id, scope)
      )
    }
  }
  if (!suppliers.length || !isCurrent(runtime, profileId)) {
    await publish()
    return { handled: false, more: false, retryAfter: null }
  }
  const host = await requireStructuredHost(runtime)
  if (!isCurrent(runtime, profileId)) {
    return { handled: false, more: false, retryAfter: null }
  }
  const cases = service.orderCatalogueCases
  const workspaceId = folderWorkspaceKey(bot.folderWorkspaceId)
  const sessionId = (await cases.latestReviewSession(bot.id, workspaceId)) ?? randomUUID()
  const initial = { botId: bot.id, workspaceId, sessionId }
  const initialReview = createReview(runtime, profileId, service, host, initial)
  const reserved = await initialReview.reserve(suppliers, initial)
  const retry =
    reserved.delivery || reserved.more
      ? null
      : await initialReview.reserveRetry(suppliers, initial, retryAfter)
  await publish()
  const delivery = reserved.delivery ?? retry?.delivery
  if (!delivery || !isCurrent(runtime, profileId)) {
    return {
      handled: reserved.more || Boolean(retry?.nextCursor),
      more: reserved.more || Boolean(retry?.nextCursor),
      retryAfter: retry?.nextCursor ?? null
    }
  }
  const review = createReview(runtime, profileId, service, host, delivery)
  if (!host.deps.store.getRecord(delivery.sessionId)) {
    await startBotSession(runtime, bot, {
      sessionId: delivery.sessionId,
      background: true,
      actsFor: { actsFor: [{ kind: 'owner' }] }
    })
  }
  const watch = watchBotTurnEnds(host)
  try {
    const update = await review.deliver(delivery.ref)
    if (update.kind === 'pending' || update.kind === 'queued' || update.kind === 'turn') {
      await watchPegolottiProductReviewActivity(
        watch,
        {
          profileId,
          botId: bot.id,
          folderWorkspaceId: bot.folderWorkspaceId,
          kind: 'order-case',
          isCurrent: () => isCurrent(runtime, profileId)
        },
        {
          sessionId: delivery.sessionId,
          clientMessageId: update.kind === 'turn' ? update.clientMessageId : delivery.operationId,
          fingerprint: delivery.fingerprint
        }
      )
    }
  } finally {
    watch.dispose()
  }
  const result = await review.settle(delivery.ref)
  await publish()
  return {
    handled: true,
    more: result.kind === 'recorded' || result.kind === 'incomplete',
    retryAfter: null
  }
}
