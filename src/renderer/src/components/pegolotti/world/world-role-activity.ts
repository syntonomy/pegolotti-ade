import type { Translate } from '@/i18n/use-translate'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { openPegolottiConversation } from '@/lib/agent-session/open/open-pegolotti-conversation'
import { botHostTarget } from '@/lib/bot-hosts'
import { useAppStore } from '@/store'
import { isPegolottiConnectorId, pegolottiSupplierName } from '../../../../../shared/pegolotti'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import type {
  PegolottiInvoiceAnalysisActivity,
  PegolottiInvoiceAnalysisBacklogFocus
} from '../../../../../shared/pegolotti-invoice-analysis-activity'
import type {
  PegolottiProductReviewActivity,
  PegolottiProductReviewPhase,
  PegolottiProductReviewStep
} from '../../../../../shared/pegolotti-product-review-activity'
import { formatPegolottiDate } from '../pegolotti-format'
import { formatUsageLimitResetClock } from '../../../../../shared/agent-session/failures/agent-session-usage-limit'
import type { PegolottiWorldActor } from './usePegolottiWorldActors'
import type { PegolottiSupplierWork } from '../../../../../shared/pegolotti-supplier-collection-activity'
import type { PegolottiBasketCartActivity } from '../../../../../shared/pegolotti-basket-carts'
import type { ActorActivity, SessionActivity } from './world-session-activity'
import { primarySupplierWork, supplierWorkStatus } from './world-supplier-work'

export function getWorldActorStateLabels(
  t: Translate
): Record<PegolottiWorldActor['state'], string> {
  return {
    idle: 'Disponible',
    busy: 'En cours',
    waiting: 'En attente',
    error: t('pegolotti.desktop.0f7df14a9272', 'Interrupted')
  }
}

export function projectWorldRoleActivity({
  hostId,
  paused,
  offline,
  observation,
  extraction,
  backlog,
  review,
  supplierWork,
  basketCartActivity
}: {
  hostId: ExecutionHostId
  paused?: boolean
  offline: boolean
  observation?: SessionActivity
  extraction?: PegolottiInvoiceAnalysisActivity
  backlog?: PegolottiInvoiceAnalysisBacklogFocus
  review?: PegolottiProductReviewActivity
  supplierWork?: readonly PegolottiSupplierWork[]
  basketCartActivity?: PegolottiBasketCartActivity
}): ActorActivity {
  const session = observation?.session
  if (offline && (!session || session.hostId === hostId)) {
    return { state: 'waiting', action: 'Ordinateur de l’assistant déconnecté', session }
  }
  if (basketCartActivity?.phase === 'running') {
    const step = basketCartActivity.currentStep
    return {
      state: 'busy',
      activity: 'cart',
      action: step
        ? `${step.operation === 'update-cart' ? 'Remplit' : 'Vérifie'} le panier · ${step.supplierName}`
        : 'Vérifie la préparation des paniers',
      ...(step && {
        worksite: { supplierId: step.supplierId, supplierName: step.supplierName }
      }),
      observedAt: basketCartActivity.observedAt
    }
  }
  if (observation?.state === 'busy' && observation.portalSupplierId) {
    return observation
  }
  if (review?.phase === 'working' || review?.phase === 'waiting') {
    return {
      state: review.phase === 'working' ? 'busy' : 'waiting',
      activity: 'catalog',
      action: productReviewLabel(review),
      observedAt: review.proof?.step?.observedAt ?? review.proof?.observedAt,
      session: {
        hostId: LOCAL_EXECUTION_HOST_ID,
        sessionId: review.sessionId,
        worktreeId: review.worktreeId
      }
    }
  }
  const collection = primarySupplierWork(supplierWork)
  if (collection?.phase === 'running') {
    return supplierWorkStatus(collection)
  }
  if (observation && observation.priority >= 2) {
    return observation
  }
  if (extraction && extraction.completed < extraction.total) {
    return {
      state: 'busy',
      activity: 'document',
      invoiceBatchSupplierId: extraction.supplierId,
      action: invoiceBatchLabel(extraction),
      observedAt: Date.parse(extraction.startedAt)
    }
  }
  if (collection) {
    return supplierWorkStatus(collection)
  }
  if (paused) {
    return { state: 'waiting', action: 'Assistant en pause', session }
  }
  if (backlog) {
    return {
      state: 'waiting',
      invoiceBatchSupplierId: backlog.supplierId,
      action: invoiceBacklogLabel(backlog),
      observedAt: backlog.lastFailure && Date.parse(backlog.lastFailure.failedAt)
    }
  }
  return observation ?? { state: 'idle' }
}

const phases: Record<PegolottiProductReviewPhase, string> = {
  requested: 'Demandé',
  queued: 'En attente dans le chat',
  working: 'En cours',
  waiting: 'Attend votre réponse',
  completed: 'Dernier tour terminé',
  interrupted: 'Dernier tour interrompu',
  unconfirmed: 'État à confirmer'
}

const steps: Record<PegolottiProductReviewStep, string> = {
  purchases: 'Lecture des achats',
  catalogue: 'Recherche de références',
  article: 'Consultation d’un article',
  proposal: 'Préparation d’un rapprochement',
  'order-case': 'Lecture du dossier de commande'
}

export function productReviewLabel(activity: PegolottiProductReviewActivity): string {
  const title =
    activity.kind === 'order-case' ? 'Examen d’une ligne de commande' : 'Rapprochement des produits'
  return `${title} · ${phases[activity.phase]}`
}

export function productReviewEvidence(
  activity: PegolottiProductReviewActivity
): string | undefined {
  const proof = activity.proof
  if (!proof) {
    return undefined
  }
  const label = proof.step
    ? `Dernière étape · ${steps[proof.step.kind]}`
    : 'Dernier événement du tour'
  const time = proof.step?.observedAt ?? proof.observedAt
  const date = time !== undefined ? new Date(time) : null
  return date && !Number.isNaN(date.getTime())
    ? `${label} · ${formatPegolottiDate(date.toISOString())}`
    : label
}

/** What the actor is doing, or why a usage limit stopped it and when it picks up again. */
export function worldActorAction(
  actor: Pick<PegolottiWorldActor, 'action' | 'usageLimit'>,
  t: Translate,
  locale: string,
  now: number = Date.now()
): string | undefined {
  const limit = actor.usageLimit
  if (!limit) {
    return actor.action
  }
  if (!limit.resumes && limit.abandoned) {
    return t(
      'pegolotti.overview.usageLimitAbandoned',
      'Usage limit reached · automatic resume abandoned'
    )
  }
  // A resume time already past is no promise: the resume is due on the next reading.
  if (!limit.resumes || limit.at === undefined || limit.at <= now) {
    return t('pegolotti.overview.usageLimitReached', 'Usage limit reached')
  }
  return t('pegolotti.overview.usageLimitResumesAt', 'Usage limit reached · resumes at {{time}}', {
    time: formatUsageLimitResetClock(limit.at, now, locale)
  })
}

export function invoiceBatchLabel(extraction: PegolottiInvoiceAnalysisActivity): string {
  const supplier = isPegolottiConnectorId(extraction.supplierId)
    ? ''
    : ` ${pegolottiSupplierName(extraction.supplierId)}`
  return `Analyse automatique des factures${supplier} · ${extraction.completed}/${extraction.total} dans ce lot`
}

export function invoiceBacklogLabel(backlog: PegolottiInvoiceAnalysisBacklogFocus): string {
  const supplier = isPegolottiConnectorId(backlog.supplierId)
    ? 'Factures'
    : `Factures ${pegolottiSupplierName(backlog.supplierId)}`
  const pending = [
    backlog.waiting ? `${backlog.waiting} à lire` : null,
    backlog.reprocessing ? `${backlog.reprocessing} à relire` : null,
    backlog.parked ? `${backlog.parked} à relancer` : null
  ]
  return [supplier, ...pending.filter(Boolean)].join(' · ')
}

export function openInvoiceBatch(actor: PegolottiWorldActor, onOpened?: () => void): void {
  const supplierId =
    actor.invoiceAnalysis?.supplierId ??
    actor.invoiceBatchSupplierId ??
    actor.invoiceBacklog?.supplierId
  const state = useAppStore.getState()
  const currentDocument = actor.invoiceAnalysis?.currentDocument
  if (
    supplierId &&
    state.activeOrcaProfileId === actor.profileId &&
    !state.orcaProfileSwitching &&
    requestPegolottiNavigation({
      destination: 'invoices',
      supplierId,
      ...(currentDocument && {
        invoiceFocus: { id: currentDocument.invoiceId, profileId: actor.profileId }
      })
    })
  ) {
    onOpened?.()
  }
}

export function openProductReviewConversation(
  actor: PegolottiWorldActor,
  onOpened?: () => void
): void {
  const review = actor.productReview
  if (review) {
    void openPegolottiConversation({
      profileId: actor.profileId,
      sessionId: review.sessionId,
      worktreeId: review.worktreeId,
      target: { kind: 'local' },
      displayName: actor.name,
      onOpened
    })
  }
}

export function openObservedWorldConversation(actor: PegolottiWorldActor, onOpened?: () => void) {
  if (!actor.session) {
    return
  }
  const { sessionId, worktreeId, hostId } = actor.session
  void openPegolottiConversation({
    profileId: actor.profileId,
    sessionId,
    worktreeId,
    target: botHostTarget(hostId),
    displayName: actor.name,
    ...(onOpened && { onOpened })
  })
}
