import type { PegolottiStoreReviewProgress } from './pegolotti-store-review'

export type PegolottiProductReviewPhase =
  | 'requested'
  | 'queued'
  | 'working'
  | 'waiting'
  | 'completed'
  | 'interrupted'
  | 'unconfirmed'

export type PegolottiProductReviewStep =
  | 'purchases'
  | 'catalogue'
  | 'article'
  | 'proposal'
  | 'order-case'

export type PegolottiProductReviewActivity = Readonly<{
  botId: string
  kind: 'review' | 'order-case'
  sessionId: string
  worktreeId: string
  phase: PegolottiProductReviewPhase
  proof?: Readonly<{
    turnItemId: string
    observedAt?: number
    step?: Readonly<{ kind: PegolottiProductReviewStep; itemId: string; observedAt: number }>
  }>
}>

export type PegolottiProductReviewActivityUpdate = Readonly<{
  profileId: string
  activity: PegolottiProductReviewActivity | null
  orderCases?: PegolottiProductOrderCaseProgress
  generalReview?: PegolottiStoreReviewProgress | null
}>

export type PegolottiProductOrderCaseProgress = Readonly<{
  botId: string
  ordersExamined: number
  ordersToCheck: number
  ordersWaitingForCatalogue: number
  discovered: number
  assigned: number
  retrying?: number
  concluded: number
  incomplete: number
  /** Incomplete cases left without a conclusion for more than a day. */
  waitingOverADay?: number
  storeProductsToResolve?: number
}>
