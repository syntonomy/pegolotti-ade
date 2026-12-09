import { z } from 'zod'
import { pegolottiLiveSupplierIdSchema } from '../../shared/pegolotti-supplier-id-schema'
import type {
  PegolottiStoreReviewSearch,
  PegolottiStoreReviewSearchCoverage,
  PegolottiStoreReviewConclusion
} from '../../shared/pegolotti-store-review'

const queryProof = z.object({
  supplierId: pegolottiLiveSupplierIdSchema,
  query: z.string().trim().min(1).max(120),
  status: z.enum(['idle', 'running', 'paused', 'complete', 'partial', 'failed']),
  total: z.number().int().nonnegative(),
  pages: z.array(
    z.object({ offset: z.number().int().nonnegative(), count: z.number().int().nonnegative() })
  )
})
type QueryProof = z.infer<typeof queryProof>

export function readProductReviewSearches(value: unknown): QueryProof[] {
  return z.array(queryProof).parse(typeof value === 'string' ? JSON.parse(value) : [])
}

export function recordProductReviewSearchPage(
  previous: QueryProof[],
  search: PegolottiStoreReviewSearch
): QueryProof[] {
  if (
    !Number.isSafeInteger(search.offset) ||
    search.offset < 0 ||
    !Number.isSafeInteger(search.limit) ||
    search.limit < 1 ||
    search.limit > 20 ||
    !Number.isSafeInteger(search.returned) ||
    search.returned < 0 ||
    search.returned > search.limit ||
    !Number.isSafeInteger(search.total) ||
    search.total < 0 ||
    search.returned > Math.max(0, search.total - search.offset)
  ) {
    throw new Error('Les informations de pagination de cette recherche sont incohérentes.')
  }
  const query = search.query.trim()
  const index = previous.findIndex(
    (proof) => proof.supplierId === search.supplierId && proof.query === query
  )
  const existing = previous[index]
  const pages = existing?.total === search.total ? existing.pages : []
  const readable = search.status === 'complete' || search.status === 'partial'
  const proof = queryProof.parse({
    supplierId: search.supplierId,
    query,
    status: search.status,
    total: search.total,
    pages: readable
      ? [
          ...pages.filter((page) => page.offset !== search.offset),
          { offset: search.offset, count: search.returned }
        ]
      : pages
  })
  return index === -1
    ? [...previous, proof]
    : previous.map((entry, position) => (position === index ? proof : entry))
}

export function productReviewSearchCoverage(
  searches: QueryProof[]
): PegolottiStoreReviewSearchCoverage[] {
  return searches.map(({ pages, ...proof }) => {
    let inspected = 0
    for (const page of pages.toSorted((first, second) => first.offset - second.offset)) {
      if (page.offset > inspected) {
        break
      }
      inspected = Math.max(inspected, page.offset + page.count)
    }
    inspected = Math.min(inspected, proof.total)
    return {
      ...proof,
      inspected,
      nextOffset:
        pages.some((page) => page.offset === 0) && inspected >= proof.total ? null : inspected
    }
  })
}

export function assertProductReviewSearchCoverage(
  searches: PegolottiStoreReviewSearchCoverage[],
  conclusion: PegolottiStoreReviewConclusion
): void {
  if (searches.some(({ status }) => status !== 'complete' && status !== 'partial')) {
    throw new Error(
      'Une recherche catalogue est indisponible ou en cours : reprends-la avant de conclure cet article.'
    )
  }
  const incomplete = searches.filter(
    ({ status, nextOffset }) => status === 'partial' || nextOffset !== null
  )
  if (
    incomplete.length &&
    (conclusion.outcome !== 'needs-review' || !conclusion.incompleteReason?.trim())
  ) {
    const remaining = incomplete.map(
      ({ supplierId, query, nextOffset }) =>
        `${supplierId} · ${query} · ${nextOffset === null ? 'catalogue partiel' : `decalage ${nextOffset}`}`
    )
    throw new Error(
      `La recherche est incomplète : reprends les pages manquantes ou conclus needs-review avec incompleteReason. ${remaining.join('; ')}`
    )
  }
}
