import type { PegolottiLiveSupplierId } from './pegolotti'
import type { PegolottiCatalogueState } from './pegolotti-catalogue'

export const PEGOLOTTI_STORE_REVIEW_WORKFLOW = 5
export const PEGOLOTTI_LOCAL_IDENTITY_POLICY = 2

export type PegolottiStoreLocalReviewResult = {
  articleId: string
  outcome: 'merged' | 'distinct' | 'unresolved'
  evidence: string
}

export type PegolottiStoreArticleReviewContext = {
  articleId: string
  revision: string
  localRevision?: string
}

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
  phase?: 'local-duplicates'
  localRevision?: string
  relatedArticleIds?: string[]
  comparison?: true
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
  phase?: 'local-duplicates'
  localRevision?: string
  results?: PegolottiStoreLocalReviewResult[]
}

export type PegolottiStoreProbableDuplicate = {
  articles: { id: string; name: string }[]
  evidence: string
}

export type PegolottiStoreReviewProgress = {
  botId: string
  revision: string
  total: number
  completed: number
  pending: number
  // Items without any supplier catalogue to compare against are never counted as settled.
  outcomes: { settled: number; noMatch: number; waitingForYou: number; notCompared: number }
  retrying: number
  nextRetryAt: number | null
  activeArticleId: string | null
  phase?: 'local-duplicates'
  aiUsageLimit?: { resetsAt: number | null }
  local?: {
    total: number
    completed: number
    pending: number
    unresolved: number
    probableDuplicates?: PegolottiStoreProbableDuplicate[]
  }
  items: {
    articleId: string
    name: string
    status: 'pending' | 'not-compared' | PegolottiStoreReviewConclusion['outcome']
    attempts: number
    lastError: string | null
    retryAt: number | null
    summary: string | null
  }[]
}
