import { isPegolottiAssistantPermissionMode } from '../../shared/bots/pegolotti-assistant-permissions'
import { hasPegolottiSupplierReadAccess } from '../../shared/bots/pegolotti-supplier-access'
import type { PegolottiStoreReviewProgress } from '../../shared/pegolotti-store-review'
import { requireStructuredHost, runtimeBotChats } from '../bots/bot-chat-session'
import { watchBotTurnEnds } from '../bots/bot-run-turn-watch'
import { mainProcessState as state } from './main-process-state'
import { prepareProductsAssistant } from './pegolotti-assistant-provisioning'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'
import { runPegolottiProductOrderCase } from './pegolotti-product-case-runtime'
import { pegolottiProductReviewPrompt } from './pegolotti-product-review-prompt'
import { readProductReviewQuotaHold } from './pegolotti-product-review-quota-hold'
import { publishPegolottiBlocking } from './pegolotti-blocking-notices'
import { runtimeBotOwnerNotice } from '../bots/bot-could-not-finish'
import {
  structuredAgentSessionPaneKey,
  structuredAgentSessionTabId
} from '../../shared/agent-session/view/structured-agent-session-projection'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { repairPegolottiProductConversions } from './pegolotti-product-conversion-repair'
import { readProductReviewSupplierScope } from '../pegolotti/restaurant-product-review-supplier-scope'
import {
  publishPegolottiGeneralReviewProgress,
  watchPegolottiProductReviewActivity
} from './pegolotti-product-review-activity'

let active: (ReturnType<typeof pegolottiProductReview> & { profileId: string }) | undefined

export function requestPegolottiProductReview(
  profileId = state.activeOrcaProfile?.profile.id
): void {
  if (!profileId || state.activeOrcaProfile?.profile.id !== profileId) {
    return
  }
  if (active?.profileId !== profileId) {
    active?.stop()
    active = { profileId, ...pegolottiProductReview(profileId) }
  }
  active.request()
}

export function stopPegolottiProductReview(): void {
  active?.stop()
  active = undefined
}

function pegolottiProductReview(profileId: string) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let running = false
  let changed = false
  let stopped = false
  let retryAt = 0
  let caseRetryAfter: string | null = null
  let nextCaseAt: number | null = 0

  const current = () => !stopped && state.activeOrcaProfile?.profile.id === profileId

  async function review(): Promise<void> {
    const runtime = state.runtime
    if (!current() || !runtime?.bots.enabled()) {
      return
    }
    const service = getPegolottiServiceForProfile(profileId)
    const prepared = await prepareProductsAssistant(profileId)
    const bot = runtime.bots.list().find(({ id }) => id === prepared.id)
    if (
      !current() ||
      state.runtime !== runtime ||
      !bot ||
      bot.paused ||
      bot.agent !== 'codex' ||
      !isPegolottiAssistantPermissionMode(bot.permissionMode)
    ) {
      return
    }
    const { localSuppliers, catalogueSuppliers: suppliers } = await readProductReviewSupplierScope(
      service,
      (id) => hasPegolottiSupplierReadAccess(bot, id)
    )
    if (!current() || state.runtime !== runtime || bot.paused) {
      return
    }
    await repairPegolottiProductConversions(profileId, bot.id, suppliers)
    const review = service.restaurantStore.productReview
    const host = await requireStructuredHost(runtime)
    const quotaHold = await readProductReviewQuotaHold(host, bot.chatSessionId)
    publishPegolottiBlocking(
      runtimeBotOwnerNotice(runtime).notify,
      `${profileId}:products`,
      quotaHold && { kind: 'ai-usage-limit', resetsAt: quotaHold.resetsAt },
      {
        worktreeId: folderWorkspaceKey(bot.folderWorkspaceId),
        ...(bot.chatSessionId && {
          paneKey: structuredAgentSessionPaneKey(
            structuredAgentSessionTabId(bot.chatSessionId),
            bot.chatSessionId
          )
        })
      }
    )
    const publish = async () => {
      const progress = await review.progress(bot.id, localSuppliers, suppliers)
      publishPegolottiGeneralReviewProgress(
        profileId,
        progress && quotaHold ? { ...progress, aiUsageLimit: quotaHold } : progress
      )
      return progress
    }
    const progress = await publish()
    if (quotaHold) {
      scheduleRetry(Math.min(quotaHold.resetsAt ?? Number.POSITIVE_INFINITY, Date.now() + 60_000))
      return
    }
    if (!progress?.activeArticleId && suppliers.length) {
      const caseRun = await runPegolottiProductOrderCase(
        runtime,
        profileId,
        service,
        bot,
        suppliers,
        caseRetryAfter
      )
      caseRetryAfter = caseRun.retryAfter
      nextCaseAt = caseRun.more ? Date.now() : (caseRun.retryAt ?? null)
      if (caseRun.retryAt) {
        scheduleNextWork(progress, caseRun.retryAt)
      }
      changed ||= caseRun.more || (caseRun.handled && Boolean(progress?.pending))
      if (caseRun.handled || !current() || state.runtime !== runtime) {
        return
      }
    }
    const delivery = await review.delivery(bot.id, localSuppliers, suppliers)
    if (!delivery || !current() || state.runtime !== runtime || bot.paused) {
      return
    }
    if (delivery.notBefore > Date.now()) {
      scheduleNextWork(progress, delivery.notBefore)
      return
    }
    const watch = watchBotTurnEnds(host)
    try {
      if (!current() || state.runtime !== runtime) {
        return
      }
      let receipt = delivery.receipt
      if (!receipt) {
        if (bot.chatSessionId && host.deps.store.getConversation(bot.chatSessionId)) {
          const [work, history] = await Promise.all([
            host.currentWork(bot.chatSessionId),
            host.history({ sessionId: bot.chatSessionId, direction: 'tail' })
          ])
          if (
            work?.activeTurn() ||
            history.page.queuedMessages?.some((message) => message.state === 'waiting')
          ) {
            scheduleRetry(Date.now() + 10_000)
            return
          }
          // One short conversation per article keeps the agent's context small and its quota low.
          await runtimeBotChats(runtime).renew(bot.id)
          if (!current() || state.runtime !== runtime) {
            return
          }
        }
        const { outcome, sessionId, fingerprint } = await runtimeBotChats(runtime).sendToChat(
          bot.id,
          pegolottiProductReviewPrompt(
            delivery,
            suppliers,
            await service.restaurantStore.replacementRules()
          ),
          {
            kind: 'agent',
            orchestration: null,
            senders: [
              {
                name: 'Pegolotti',
                party: {
                  address: 'pegolotti:product-review',
                  terminalHandle: null,
                  orcaSessionId: null
                }
              }
            ]
          }
        )
        if (!current() || state.runtime !== runtime) {
          return
        }
        if (
          outcome.kind === 'refused' ||
          (outcome.kind === 'sent' && outcome.submission?.dispatchState === 'rejected')
        ) {
          const notBefore = await review.interrupted(
            delivery,
            'La distribution du travail a été refusée.'
          )
          scheduleNextWork(await publish(), notBefore)
          return
        }
        receipt = { sessionId, clientMessageId: outcome.clientMessageId, fingerprint }
        await review.dispatched(delivery, receipt)
      }
      await publish()
      const completion = await watchPegolottiProductReviewActivity(
        watch,
        {
          profileId,
          botId: bot.id,
          folderWorkspaceId: bot.folderWorkspaceId,
          isCurrent: () => current() && state.runtime === runtime,
          hasBusinessResult: async () => {
            return await review.hasResult(delivery)
          }
        },
        receipt
      )
      if (!current() || state.runtime !== runtime) {
        return
      }
      let notBefore: number | undefined
      if (await review.acknowledge(delivery)) {
        retryAt = 0
        changed = true
      } else {
        const reason =
          'unavailable' in completion
            ? `Le résultat du tour ne peut pas être confirmé (${completion.unavailable}).`
            : completion.error ||
              completion.message ||
              'Le tour a terminé sans reçu métier pour cet article.'
        notBefore = await review.interrupted(delivery, reason)
      }
      const progress = await publish()
      if (notBefore !== undefined) {
        scheduleNextWork(progress, notBefore)
      }
    } catch (error) {
      if (current() && state.runtime === runtime) {
        const reason =
          error instanceof Error ? error.message : 'La revue de cet article a été interrompue.'
        const notBefore = await review.interrupted(delivery, reason)
        scheduleNextWork(await publish(), notBefore)
      }
    } finally {
      watch.dispose()
    }
  }

  function scheduleNextWork(
    progress: PegolottiStoreReviewProgress | null,
    notBefore: number
  ): void {
    const articles =
      progress?.items.flatMap((item) => (item.status === 'pending' ? [item.retryAt ?? 0] : [])) ??
      []
    scheduleRetry(Math.min(notBefore, nextCaseAt ?? Number.POSITIVE_INFINITY, ...articles))
  }

  function scheduleRetry(notBefore = Date.now() + 60_000): void {
    retryAt = Math.max(Date.now() + 2000, notBefore)
    changed = true
  }

  function request(): void {
    if (!current()) {
      return
    }
    if (running) {
      changed = true
      return
    }
    clearTimeout(timer)
    timer = setTimeout(
      () => {
        running = true
        changed = false
        void review()
          .catch((error: unknown) => {
            console.warn('[pegolotti] Le rapprochement automatique sera repris.', error)
            scheduleRetry()
          })
          .finally(() => {
            running = false
            if (changed) {
              request()
            }
          })
      },
      Math.max(2000, retryAt - Date.now())
    )
    timer.unref()
  }

  return {
    request,
    stop: () => {
      stopped = true
      clearTimeout(timer)
    }
  }
}
