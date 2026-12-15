import { useMemo, useSyncExternalStore } from 'react'
import { useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { readBotHostState, subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'
import { botHostTarget, botRefKey } from '@/lib/bot-hosts'
import { getStructuredAgentSessionStatusFeed } from '@/runtime/native-chat/status/structured-agent-session-status-feed'
import { useAppStore } from '@/store'
import { selectSidebarChildrenByParentIdentity } from '@/store/slices/worktrees/metadata/cross-store-lineage-parents'
import { DEFAULT_BOT_AVATAR_COLOR } from '../../../../../shared/bots/bot-avatar-color'
import {
  findPegolottiInvoicesAssistant,
  findPegolottiPurchasingAssistant
} from '../../../../../shared/bots/pegolotti-supplier-access'
import type { Bot } from '../../../../../shared/bot-types'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import type { PegolottiLiveSupplierId } from '../../../../../shared/pegolotti'
import type { PegolottiBasketCartActivity } from '../../../../../shared/pegolotti-basket-carts'
import type {
  PegolottiInvoiceAnalysisActivity,
  PegolottiInvoiceAnalysisBacklogFocus
} from '../../../../../shared/pegolotti-invoice-analysis-activity'
import type { PegolottiInvoiceDelegationActivity } from '../../../../../shared/pegolotti-invoice-delegation-link'
import type { PegolottiPortalSupplierId } from '../../../../../shared/pegolotti-portal-preview'
import type { PegolottiOrchestratedWork } from '../../../../../shared/pegolotti-orchestrated-work'
import type {
  PegolottiProductOrderCaseProgress,
  PegolottiProductReviewActivity
} from '../../../../../shared/pegolotti-product-review-activity'
import type { PegolottiSupplierWork } from '../../../../../shared/pegolotti-supplier-collection-activity'
import { reuseEqualJson } from '../../../../../shared/reuse-equal-json'
import { subscribeToBasketCartActivity } from './basket-cart-activity-feed'
import { subscribeToInvoiceAnalysisActivity } from './invoice-analysis-activity-feed'
import { subscribeToInvoiceDelegationActivity } from './invoice-delegation-activity-feed'
import {
  subscribeToProductReviewActivity,
  type ProductReviewFeed
} from './product-review-activity-feed'
import { subscribeToSupplierCollectionActivity } from './supplier-collection-activity-feed'
import { subscribeToPegolottiOrchestratedWork } from './orchestrated-work-feed'
import { worldActorWorkspaces } from './world-actor-workspaces'
import { projectWorldRoleActivity } from './world-role-activity'
import {
  worldHomeSupplier,
  worldRoleStation,
  type PegolottiWorldRoleStation
} from './world-role-stations'
import { projectWorldSessionActivity } from './world-session-activity'
import { groupSupplierWorkByBot } from './world-supplier-work'
import {
  mergeWorldOrchestratedActors,
  type PegolottiWorldTaskBrowser
} from './world-orchestrated-work'

export type PegolottiWorldActor = {
  id: string
  profileId: string
  botId?: string
  hostId: ExecutionHostId
  name: string
  color: string
  state: 'idle' | 'busy' | 'waiting' | 'error'
  station?: PegolottiWorldRoleStation
  action?: string
  /** The last turn ended on the AI usage limit: whether it resumes by itself (and when), or why not. */
  usageLimit?: { resumes: true; at?: number } | { resumes: false; abandoned: boolean }
  activity?: 'browser' | 'document' | 'catalog' | 'calculation' | 'cart'
  worksite?: { supplierId: PegolottiLiveSupplierId; supplierName: string }
  homeSupplierId?: PegolottiLiveSupplierId
  portalSupplierId?: PegolottiPortalSupplierId
  session?: { sessionId: string; worktreeId: string; hostId: ExecutionHostId }
  sessionObservedAt?: number
  observedAt?: number
  invoiceBatchSupplierId?: PegolottiLiveSupplierId
  invoiceAnalysis?: PegolottiInvoiceAnalysisActivity
  invoiceBacklog?: PegolottiInvoiceAnalysisBacklogFocus
  invoiceDelegation?: PegolottiInvoiceDelegationActivity
  productReview?: PegolottiProductReviewActivity
  productOrderCases?: PegolottiProductOrderCaseProgress
  supplierWork?: readonly PegolottiSupplierWork[]
  basketCartActivity?: PegolottiBasketCartActivity
  orchestratedWork?: readonly PegolottiOrchestratedWork[]
  taskBrowser?: PegolottiWorldTaskBrowser | null
}

const EMPTY_ACTORS: readonly PegolottiWorldActor[] = []

function createActorsStore(
  profileId: string | null,
  bots: readonly Bot[],
  children: ReturnType<typeof selectSidebarChildrenByParentIdentity>
) {
  const owners = worldActorWorkspaces(bots, children)
  const localBots = bots.filter(({ hostId }) => hostId === LOCAL_EXECUTION_HOST_ID)
  const invoiceAssistant = findPegolottiInvoicesAssistant(localBots)
  const purchasingAssistant = findPegolottiPurchasingAssistant(localBots)
  const feeds = new Map(
    Array.from(owners.keys(), (host) => [
      host,
      getStructuredAgentSessionStatusFeed(botHostTarget(host))
    ])
  )
  let snapshot = EMPTY_ACTORS
  let dirty = true
  let extraction: PegolottiInvoiceAnalysisActivity | null = null
  let invoiceBacklog: PegolottiInvoiceAnalysisBacklogFocus | undefined
  let invoiceDelegation: PegolottiInvoiceDelegationActivity | null = null
  let productFeed: ProductReviewFeed | null = null
  let collectionWork: readonly PegolottiSupplierWork[] | null = null
  let cartActivity: PegolottiBasketCartActivity | null = null
  let orchestratedWork: readonly PegolottiOrchestratedWork[] = []

  function getSnapshot(): readonly PegolottiWorldActor[] {
    if (!profileId) {
      return EMPTY_ACTORS
    }
    if (!dirty) {
      return snapshot
    }
    dirty = false
    const activities = projectWorldSessionActivity(owners, feeds)
    const supplierAssignments = groupSupplierWorkByBot(localBots, collectionWork ?? [])
    const botActors = bots.map((bot): PegolottiWorldActor => {
      const observation = activities.get(botRefKey(bot))
      const invoiceAnalysis =
        invoiceAssistant === bot && extraction && extraction.completed < extraction.total
          ? extraction
          : undefined
      const localProducts = bot.hostId === LOCAL_EXECUTION_HOST_ID ? productFeed : null
      const review = localProducts?.activity?.botId === bot.id ? localProducts.activity : undefined
      const orderCases = localProducts?.orderCases
      const productOrderCases =
        orderCases?.botId === bot.id &&
        (orderCases.discovered ||
          orderCases.ordersExamined ||
          orderCases.ordersToCheck ||
          orderCases.ordersWaitingForCatalogue)
          ? orderCases
          : undefined
      const supplierWork =
        bot.hostId === LOCAL_EXECUTION_HOST_ID ? supplierAssignments.get(bot.id) : undefined
      const backlog = invoiceAssistant === bot && !invoiceAnalysis ? invoiceBacklog : undefined
      const basketCartActivity =
        purchasingAssistant === bot ? (cartActivity ?? undefined) : undefined
      const current = projectWorldRoleActivity({
        hostId: bot.hostId,
        paused: bot.paused,
        offline: readBotHostState(bot.hostId) === 'offline',
        observation,
        extraction: invoiceAnalysis,
        backlog,
        review,
        supplierWork,
        basketCartActivity
      })
      const {
        state,
        action,
        usageLimit,
        activity,
        worksite,
        portalSupplierId,
        session,
        invoiceBatchSupplierId
      } = current
      return {
        id: `${profileId}\u0000${botRefKey(bot)}`,
        profileId,
        botId: bot.id,
        hostId: bot.hostId,
        name: bot.name,
        color: bot.avatarColor ?? DEFAULT_BOT_AVATAR_COLOR,
        state,
        station: bot.hostId === LOCAL_EXECUTION_HOST_ID ? worldRoleStation(bot) : undefined,
        homeSupplierId: bot.hostId === LOCAL_EXECUTION_HOST_ID ? worldHomeSupplier(bot) : undefined,
        action,
        ...(usageLimit && { usageLimit }),
        activity,
        worksite,
        portalSupplierId,
        session,
        ...(observation && current === observation && { sessionObservedAt: observation.at }),
        observedAt: observation === current ? observation.at : current.observedAt,
        invoiceBatchSupplierId,
        invoiceAnalysis,
        invoiceBacklog: backlog,
        invoiceDelegation:
          bot.hostId === LOCAL_EXECUTION_HOST_ID && invoiceDelegation?.recipientBotId === bot.id
            ? invoiceDelegation
            : undefined,
        productReview: review,
        productOrderCases,
        supplierWork,
        basketCartActivity
      }
    })
    snapshot = reuseEqualJson(
      snapshot,
      mergeWorldOrchestratedActors(botActors, profileId, orchestratedWork)
    )
    return snapshot
  }

  function subscribe(listener: () => void): () => void {
    if (!profileId) {
      return () => {}
    }
    const invalidate = (): void => {
      dirty = true
      listener()
    }
    const cleanups = [subscribeToBotChanges(invalidate)]
    const stopOrchestration = subscribeToPegolottiOrchestratedWork(profileId, (activity) => {
      orchestratedWork = activity?.work ?? []
      invalidate()
    })
    cleanups.push(() => {
      stopOrchestration()
      orchestratedWork = []
      dirty = true
    })
    for (const feed of feeds.values()) {
      cleanups.push(feed.activate(), feed.subscribe(invalidate))
    }
    if (invoiceAssistant) {
      const unsubscribe = subscribeToInvoiceAnalysisActivity(profileId, (update) => {
        extraction = update?.activity ?? null
        invoiceBacklog = update?.backlog
        invalidate()
      })
      const stopDelegation = subscribeToInvoiceDelegationActivity(profileId, (activity) => {
        invoiceDelegation = activity
        invalidate()
      })
      cleanups.push(() => {
        unsubscribe()
        stopDelegation()
        extraction = null
        invoiceBacklog = undefined
        invoiceDelegation = null
        dirty = true
      })
    }
    if (purchasingAssistant) {
      const unsubscribe = subscribeToBasketCartActivity(profileId, (activity) => {
        cartActivity = activity
        invalidate()
      })
      cleanups.push(() => {
        unsubscribe()
        cartActivity = null
        dirty = true
      })
    }
    if (feeds.has(LOCAL_EXECUTION_HOST_ID)) {
      const unsubscribe = subscribeToProductReviewActivity(profileId, (activity) => {
        productFeed = activity
        invalidate()
      })
      cleanups.push(() => {
        unsubscribe()
        productFeed = null
        dirty = true
      })
    }
    if (localBots.length > 0) {
      const unsubscribe = subscribeToSupplierCollectionActivity(profileId, (work) => {
        collectionWork = work
        invalidate()
      })
      cleanups.push(() => {
        unsubscribe()
        collectionWork = null
        dirty = true
      })
    }
    dirty = true
    return () => cleanups.toReversed().forEach((cleanup) => cleanup())
  }

  return { getSnapshot, subscribe }
}

export function usePegolottiWorldActors(enabled = true): readonly PegolottiWorldActor[] {
  const botsEnabled = useBotsEnabled()
  const bots = useBots(enabled && botsEnabled)
  const profileId = useAppStore((state) =>
    enabled && !state.orcaProfileSwitching ? state.activeOrcaProfileId : null
  )
  const children = useAppStore(selectSidebarChildrenByParentIdentity)
  const { getSnapshot, subscribe } = useMemo(
    () => createActorsStore(profileId, bots, children),
    [profileId, bots, children]
  )
  return useSyncExternalStore(subscribe, getSnapshot, () => EMPTY_ACTORS)
}
