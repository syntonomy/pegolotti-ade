import type {
  PegolottiProductOrderCaseProgress,
  PegolottiProductReviewActivity,
  PegolottiProductReviewActivityUpdate,
  PegolottiProductReviewPhase,
  PegolottiProductReviewStep
} from '../../shared/pegolotti-product-review-activity'
import { PEGOLOTTI_MCP_NAME } from '../../shared/pegolotti-supplier-chat'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type {
  BotRunObservation,
  BotRunSend,
  BotTurnEnd,
  BotTurnWatch
} from '../bots/bot-run-turn-watch'
import { mainProcessState as state } from './main-process-state'
import { publishPegolottiWebActivityChange } from './pegolotti-web-activity-change'
import type { PegolottiStoreReviewProgress } from '../../shared/pegolotti-store-review'

const steps = new Map<string, PegolottiProductReviewStep>([
  ['lister_articles_achetes', 'purchases'],
  ['consulter_article_magasin', 'article'],
  ['lister_articles_magasin', 'article'],
  ['rechercher_catalogue_fournisseur', 'catalogue'],
  ['rechercher_candidats_catalogue', 'catalogue'],
  ['proposer_rapprochement_produit', 'proposal'],
  ['consulter_cas_rapprochement_commande', 'order-case']
])

let latest:
  | { update: PegolottiProductReviewActivityUpdate; key: string; isCurrent: () => boolean }
  | undefined
let latestCases:
  | { profileId: string; progress: PegolottiProductOrderCaseProgress; key: string }
  | undefined
let latestGeneral:
  | { profileId: string; progress: PegolottiStoreReviewProgress | null; key: string }
  | undefined

export function readPegolottiProductReviewActivity(
  profileId: string
): PegolottiProductReviewActivityUpdate {
  const activity =
    latest?.update.profileId === profileId && latest.isCurrent() ? latest.update.activity : null
  return {
    profileId,
    activity,
    ...(latestCases?.profileId === profileId && { orderCases: latestCases.progress }),
    ...(latestGeneral?.profileId === profileId && { generalReview: latestGeneral.progress })
  }
}

export function publishPegolottiGeneralReviewProgress(
  profileId: string,
  progress: PegolottiStoreReviewProgress | null
): void {
  if (state.activeOrcaProfile?.profile.id !== profileId) {
    return
  }
  const key = JSON.stringify(progress)
  if (latestGeneral?.profileId === profileId && latestGeneral.key === key) {
    return
  }
  latestGeneral = { profileId, progress, key }
  broadcast(profileId)
  publishPegolottiWebActivityChange(profileId)
}

function broadcast(profileId: string): void {
  const window = state.mainWindow
  if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) {
    try {
      window.webContents.send(
        'pegolotti:productReviewActivityChanged',
        readPegolottiProductReviewActivity(profileId)
      )
    } catch {
      // The review is independent of the window closing.
    }
  }
}

export function publishPegolottiOrderCaseProgress(
  profileId: string,
  progress: PegolottiProductOrderCaseProgress
): void {
  if (state.activeOrcaProfile?.profile.id !== profileId) {
    return
  }
  const key = JSON.stringify(progress)
  if (latestCases?.profileId === profileId && latestCases.key === key) {
    return
  }
  latestCases = { profileId, progress, key }
  broadcast(profileId)
  publishPegolottiWebActivityChange(profileId)
}

export async function watchPegolottiProductReviewActivity(
  watch: BotTurnWatch,
  {
    profileId,
    botId,
    folderWorkspaceId,
    kind = 'review',
    isCurrent,
    hasBusinessResult
  }: {
    profileId: string
    botId: string
    folderWorkspaceId: string
    kind?: 'review' | 'order-case'
    isCurrent: () => boolean
    hasBusinessResult?: () => Promise<boolean>
  },
  receipt: BotRunSend
): Promise<BotTurnEnd> {
  let proof: PegolottiProductReviewActivity['proof']
  const current = () => isCurrent() && state.activeOrcaProfile?.profile.id === profileId
  const publish = (phase: PegolottiProductReviewPhase): void => {
    if (!current()) {
      return
    }
    const activity = {
      kind,
      botId,
      worktreeId: folderWorkspaceKey(folderWorkspaceId),
      sessionId: receipt.sessionId,
      phase,
      proof
    }
    const update = { profileId, activity }
    const key = JSON.stringify(update)
    if (latest?.key === key && latest.isCurrent()) {
      return
    }
    latest = { update, key, isCurrent: current }
    broadcast(profileId)
  }
  const observe = (observation: BotRunObservation): void => {
    if ('turnItemId' in observation) {
      const tool = observation.latestTool
      const kind = tool?.server === PEGOLOTTI_MCP_NAME ? steps.get(tool.name) : undefined
      const previousStep = proof?.turnItemId === observation.turnItemId ? proof.step : undefined
      proof = {
        turnItemId: observation.turnItemId,
        observedAt: observation.observedAt,
        step:
          tool && kind ? { kind, itemId: tool.itemId, observedAt: tool.observedAt } : previousStep
      }
    }
    if (observation.phase !== 'settled') {
      publish(observation.phase)
    }
  }

  publish('requested')
  try {
    const end = await watch.next(receipt, observe)
    const confirmed = !hasBusinessResult || (await hasBusinessResult())
    publish(
      'unavailable' in end
        ? 'unconfirmed'
        : end.outcome === 'success' && confirmed
          ? 'completed'
          : 'interrupted'
    )
    return end
  } catch (error) {
    publish('unconfirmed')
    throw error
  }
}
