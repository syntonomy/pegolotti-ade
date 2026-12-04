import { isPegolottiAssistantPermissionMode } from '../../shared/bots/pegolotti-assistant-permissions'
import { hasPegolottiSupplierReadAccess } from '../../shared/bots/pegolotti-supplier-access'
import { requireStructuredHost, runtimeBotChats } from '../bots/bot-chat-session'
import { watchBotTurnEnds } from '../bots/bot-run-turn-watch'
import { mainProcessState as state } from './main-process-state'
import { prepareProductsAssistant } from './pegolotti-assistant-provisioning'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'
import { runPegolottiProductOrderCase } from './pegolotti-product-case-runtime'
import { watchPegolottiProductReviewActivity } from './pegolotti-product-review-activity'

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
  let retryRevision: string | undefined
  let retryAt = 0
  let caseRetryAfter: string | null = null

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
    const caseRun = await runPegolottiProductOrderCase(
      runtime,
      profileId,
      service,
      bot,
      suppliers,
      caseRetryAfter
    )
    caseRetryAfter = caseRun.retryAfter
    changed ||= caseRun.more
    if (caseRun.handled || !current() || state.runtime !== runtime) {
      return
    }
    const review = service.restaurantStore.productReview
    const delivery = await review.delivery(bot.id, suppliers)
    if (!delivery || !current() || state.runtime !== runtime || bot.paused) {
      return
    }
    const watch = watchBotTurnEnds(await requireStructuredHost(runtime))
    try {
      if (!current() || state.runtime !== runtime) {
        return
      }
      let receipt = delivery.receipt
      if (!receipt) {
        const { outcome, sessionId, fingerprint } = await runtimeBotChats(runtime).sendToChat(
          bot.id,
          'Les justificatifs d’achat ou les catalogues autorisés ont changé. Utilise uniquement les outils métier Pegolotti. Identifie les articles avec lister_articles_achetes et vérifie leurs liens existants dans Mon magasin. Examine les références qui restent à rapprocher en distinguant identité, conditionnement différent et alternative. Enregistre les propositions étayées exclusivement avec proposer_rapprochement_produit, une fois par article en regroupant les références candidates. L’outil tient lui-même les tâches natives à jour. Termine en indiquant les propositions enregistrées et les preuves insuffisantes. Les propositions restent à confirmer dans Mon magasin.',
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
          scheduleRetry(delivery.revision)
          return
        }
        receipt = { sessionId, clientMessageId: outcome.clientMessageId, fingerprint }
        await review.dispatched(delivery, receipt)
      }
      const completion = await watchPegolottiProductReviewActivity(
        watch,
        {
          profileId,
          botId: bot.id,
          folderWorkspaceId: bot.folderWorkspaceId,
          isCurrent: () => current() && state.runtime === runtime
        },
        receipt
      )
      if (!current() || state.runtime !== runtime) {
        return
      }
      if ('outcome' in completion && completion.outcome === 'success') {
        await review.acknowledge(delivery)
      } else {
        await review.interrupted(delivery)
        scheduleRetry(delivery.revision)
      }
    } finally {
      watch.dispose()
    }
  }

  function scheduleRetry(revision: string): void {
    if (retryRevision !== revision) {
      retryRevision = revision
      retryAt = Date.now() + 60_000
      changed = true
    }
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
          .catch(() => {
            console.warn('[pegolotti] Le rapprochement automatique reprendra au prochain relevé.')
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
