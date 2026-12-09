import { isPegolottiAssistantPermissionMode } from '../../shared/bots/pegolotti-assistant-permissions'
import { hasPegolottiSupplierReadAccess } from '../../shared/bots/pegolotti-supplier-access'
import type { PegolottiStoreReviewProgress } from '../../shared/pegolotti-store-review'
import { requireStructuredHost, runtimeBotChats } from '../bots/bot-chat-session'
import { watchBotTurnEnds } from '../bots/bot-run-turn-watch'
import { mainProcessState as state } from './main-process-state'
import { prepareProductsAssistant } from './pegolotti-assistant-provisioning'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'
import { runPegolottiProductOrderCase } from './pegolotti-product-case-runtime'
import { repairPegolottiProductConversions } from './pegolotti-product-conversion-repair'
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
    const available = service.liveSupplierIds()
    if (!available.length) {
      return
    }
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
    const suppliers = service
      .liveSupplierIds()
      .filter((id) => hasPegolottiSupplierReadAccess(bot, id))
    await repairPegolottiProductConversions(profileId, bot.id, suppliers)
    const review = service.restaurantStore.productReview
    const publish = async () => {
      const progress = await review.progress(bot.id, suppliers)
      publishPegolottiGeneralReviewProgress(profileId, progress)
      return progress
    }
    const progress = await publish()
    if (!progress?.activeArticleId) {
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
    const delivery = await review.delivery(bot.id, suppliers)
    if (!delivery || !current() || state.runtime !== runtime || bot.paused) {
      return
    }
    if (delivery.notBefore > Date.now()) {
      scheduleNextWork(progress, delivery.notBefore)
      return
    }
    const host = await requireStructuredHost(runtime)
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
        }
        const { outcome, sessionId, fingerprint } = await runtimeBotChats(runtime).sendToChat(
          bot.id,
          [
            'Reprends la revue de cet article précis de Mon magasin. Utilise le skill pegolotti-rapprocher-produits et uniquement les outils métier Pegolotti.',
            JSON.stringify({
              articleId: delivery.article.id,
              name: delivery.article.name,
              unit: delivery.article.unit,
              articlesApparentes: delivery.relatedArticleIds ?? [],
              revision: delivery.revision,
              fournisseurs: suppliers
            }),
            'Lis cet article avec consulter_article_magasin et ses références existantes. Recherche ensuite les candidats chez chacun des fournisseurs indiqués, y compris le fournisseur d’origine. Une recherche peut légitimement ne rien trouver ; une erreur de lecture doit être corrigée et ne compte jamais comme une recherche terminée.',
            'Examine d’abord les articlesApparentes et leurs références : ils désignent une même famille commerciale à vérifier ensemble, sans présumer une identité. Résous leurs rapprochements avant d’étendre la recherche aux alternatives.',
            'Compare toutes les références pertinentes et leurs preuves ; conserve les différences de marque, recette, format et conditionnement. Enregistre les résultats étayés avec proposer_rapprochement_produit, en regroupant les offres par article. Les liens sûrs seront appliqués et les ambiguïtés resteront visibles.',
            'Après les lectures et résultats enregistrés, appelle conclure_revue_article_magasin avec exactement articleId et revision ci-dessus, examinedSuppliers contenant tous les fournisseurs indiqués, un résumé des liens appliqués et réserves, et outcome reviewed, no-match ou needs-review. Aucun reçu de conclusion ne doit être publié si un outil a échoué et n’a pas été repris avec succès.',
            'Traite cet article jusqu’au reçu métier ; le système distribue ensuite le suivant. Pour les outils paginés, limite ne dépasse jamais 20 et les pages suivantes utilisent decalage.',
            'Reprends une recherche via consulter_article_magasin.revueAutomatique.searches : utilise le même query et nextOffset pour poursuivre ses pages. Une couverture partielle exige outcome needs-review avec incompleteReason précis ; une lecture failed, paused, idle ou running ne permet jamais de conclure.'
          ].join('\n'),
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
            const progress = await review.progress(bot.id, suppliers)
            return (
              progress?.revision === delivery.revision &&
              progress.items.some(
                (item) => item.articleId === delivery.article.id && item.status !== 'pending'
              ) === true
            )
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
