import type { PegolottiLiveSupplierId } from './pegolotti'
import type { PegolottiCatalogueState } from './pegolotti-catalogue'

export const PEGOLOTTI_STORE_REVIEW_WORKFLOW = 4

export type PegolottiStoreReviewReceipt =
  | { recorded: true; articleId: string; revision: string }
  | {
      recorded: false
      superseded: true
      articleId: string
      revision: string
      currentRevision: string
      canonicalArticleId: string | null
      nextArticleId: string | null
      nextAction: 'finish-turn-and-yield-to-current-work'
    }

export type PegolottiStoreReviewSearch = {
  supplierId: PegolottiLiveSupplierId
  query: string
  offset: number
  limit: number
  returned: number
  total: number
  status: PegolottiCatalogueState['status']
}

export type PegolottiStoreReviewSearchCoverage = {
  supplierId: PegolottiLiveSupplierId
  query: string
  status: PegolottiCatalogueState['status']
  total: number
  inspected: number
  nextOffset: number | null
}

export type PegolottiStoreReviewArticleRead = {
  revision: string
  searches: PegolottiStoreReviewSearchCoverage[]
  publicationError?: string | null
  superseded?: true
  nextAction?: 'finish-turn-and-yield-to-current-work'
}

export type PegolottiStoreReviewConclusion = {
  articleId: string
  revision: string
  outcome: 'reviewed' | 'no-match' | 'needs-review'
  summary: string
  examinedSuppliers: PegolottiLiveSupplierId[]
  incompleteReason?: string
}

export type PegolottiStoreReviewProgress = {
  botId: string
  revision: string
  total: number
  completed: number
  pending: number
  retrying: number
  nextRetryAt: number | null
  activeArticleId: string | null
  items: {
    articleId: string
    name: string
    status: 'pending' | PegolottiStoreReviewConclusion['outcome']
    attempts: number
    lastError: string | null
    retryAt: number | null
    summary: string | null
  }[]
}
