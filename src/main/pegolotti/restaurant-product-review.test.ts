import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import Database from '../sqlite/sync-database'
import { SupplierStorage } from './supplier-storage'

const suppliers = [
  { id: 'halal-food-service', name: 'Halal Food Service', description: '', orderSource: 'portal' },
  { id: 'metro', name: 'METRO', description: '' }
] as const
const scope = ['halal-food-service', 'metro'] as const
const completeSearch = {
  query: 'lentilles',
  offset: 0,
  limit: 20,
  returned: 1,
  total: 1,
  status: 'complete'
} as const

function prepare(root: string) {
  const storage = new SupplierStorage(root, suppliers)
  const revision = storage.beginRun('halal-food-service', 'original', 'manual')!
  storage.completeRun(
    'halal-food-service',
    'original',
    revision,
    {
      prices: [],
      invoices: [],
      orders: [
        {
          id: 'order-101',
          reference: 'COMPTE-101',
          orderedOn: '2026-11-15',
          status: null,
          totalCents: 500,
          currency: 'EUR',
          detailsStatus: 'available',
          source: 'portal',
          lines: [
            {
              name: 'Lentilles 1 kg',
              reference: 'L-10',
              quantity: 1,
              unitPriceCents: 250,
              totalCents: 250,
              taxBasis: 'HT'
            },
            {
              name: 'Pois chiches 1 kg',
              reference: 'P-20',
              quantity: 1,
              unitPriceCents: 250,
              totalCents: 250,
              taxBasis: 'HT'
            }
          ]
        }
      ]
    },
    '2026-11-23T11:00:00.000Z'
  )
  const { scanId } = storage.catalogueProducts.begin('metro')
  storage.catalogueProducts.commitPage('metro', scanId, {
    nextCursor: null,
    products: [
      { id: 'metro-l10', name: 'Lentilles', reference: 'M-10', packaging: '1 kg', amountCents: 300 }
    ]
  })
  return storage.restaurantStore.productReview
}

it('requires a receipt for each article after real successful reads, including previously acknowledged reviews', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-product-review-coverage-'))
  try {
    const review = prepare(root)
    const previous = review.delivery('seed', scope)!
    const db = new Database(join(root, 'suppliers.sqlite3'))
    try {
      db.prepare('INSERT INTO restaurantProductReviewDelivery (scope, revision) VALUES (?, ?)').run(
        JSON.stringify([2, 'products', scope]),
        'legacy-acknowledged-review'
      )
      db.prepare(`INSERT INTO restaurantProductReviewArticles
        (scope, productId, revision, outcome, summary, completedAt)
        VALUES (?, ?, ?, 'needs-review', 'Un blocage technique avait été classé comme ambiguïté.', '2026-12-09T18:00:00.000Z')`).run(
        JSON.stringify([3, 'products', [...scope].sort()]),
        previous.article.id,
        previous.revision
      )
    } finally {
      db.close()
    }
    const delivery = review.delivery('products', scope)!
    review.dispatched(delivery, {
      sessionId: 'native-turn-still-running',
      clientMessageId: 'article-review',
      fingerprint: 'article-review'
    })
    expect(review.progress('products', scope)).toMatchObject({ total: 2, completed: 0, pending: 2 })
    expect(review.acknowledge(delivery)).toBe(false)
    const conclusion = {
      articleId: delivery.article.id,
      revision: delivery.revision,
      outcome: 'no-match' as const,
      summary: 'Catalogue et références consultés ; aucune référence équivalente attestée.',
      examinedSuppliers: [...scope]
    }
    expect(() => review.completeArticle('products', scope, conclusion)).toThrow(
      'La lecture de cet article'
    )
    review.recordArticleRead('products', scope, delivery.article.id)
    review.recordSupplierSearch('products', scope, {
      ...completeSearch,
      supplierId: 'halal-food-service'
    })
    expect(() => review.completeArticle('products', scope, conclusion)).toThrow(
      'une recherche réussie chez chaque fournisseur'
    )
    review.recordSupplierSearch('products', scope, { ...completeSearch, supplierId: 'metro' })
    review.recordPublicationResult(
      'products',
      scope,
      delivery.article.id,
      'Les données du catalogue ont changé pendant le rapprochement.'
    )
    const failed = new SupplierStorage(root, suppliers).restaurantStore.productReview
    expect(() =>
      failed.completeArticle('products', scope, { ...conclusion, outcome: 'needs-review' })
    ).toThrow('Le rapprochement doit être repris avant de conclure')
    expect(failed.progress('products', scope)?.completed).toBe(0)
    failed.recordPublicationResult('products', scope, delivery.article.id, null)
    review.completeArticle('products', scope, conclusion)
    expect(review.progress('products', scope)).toMatchObject({
      completed: 1,
      activeArticleId: delivery.article.id
    })
    expect(review.acknowledge(delivery)).toBe(true)
    const reopened = new SupplierStorage(root, suppliers).restaurantStore.productReview
    expect(reopened.progress('products', scope)).toMatchObject({
      total: 2,
      completed: 1,
      pending: 1,
      activeArticleId: null
    })
    const next = reopened.delivery('products', scope.toReversed())!
    expect(next.article.id).not.toBe(delivery.article.id)
    reopened.recordArticleRead('products', scope, next.article.id)
    reopened.recordSupplierSearch('products', scope, {
      ...completeSearch,
      supplierId: 'halal-food-service'
    })
    reopened.recordSupplierSearch('products', scope, { ...completeSearch, supplierId: 'metro' })
    reopened.completeArticle('products', scope, {
      ...conclusion,
      articleId: next.article.id,
      outcome: 'needs-review',
      summary: 'Conditionnement absent : comparaison conservée sans lien appliqué.'
    })
    expect(reopened.acknowledge(next)).toBe(true)
    expect(reopened.progress('products', scope)).toMatchObject({
      total: 2,
      completed: 2,
      pending: 0
    })
    expect(reopened.delivery('products', scope)).toBeNull()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('resumes unread catalogue pages and refuses failed searches before an explicit coverage receipt', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-product-review-search-pages-'))
  try {
    const review = prepare(root)
    const delivery = review.delivery('products', scope)!
    review.recordArticleRead('products', scope, delivery.article.id)
    review.recordSupplierSearch('products', scope, {
      ...completeSearch,
      supplierId: 'halal-food-service',
      limit: 1,
      total: 2
    })
    review.recordSupplierSearch('products', scope, { ...completeSearch, supplierId: 'metro' })
    const conclusion = {
      articleId: delivery.article.id,
      revision: delivery.revision,
      outcome: 'no-match' as const,
      summary: 'Aucune référence correspondante dans les résultats lus.',
      examinedSuppliers: [...scope]
    }
    expect(() => review.completeArticle('products', scope, conclusion)).toThrow()
    const resumed = new SupplierStorage(root, suppliers).restaurantStore.productReview
    expect(resumed.recordArticleRead('products', scope, delivery.article.id)).toMatchObject({
      searches: expect.arrayContaining([
        expect.objectContaining({
          supplierId: 'halal-food-service',
          total: 2,
          inspected: 1,
          nextOffset: 1
        })
      ])
    })
    resumed.recordSupplierSearch('products', scope, {
      ...completeSearch,
      supplierId: 'halal-food-service',
      offset: 1,
      limit: 1,
      total: 2
    })
    resumed.recordSupplierSearch('products', scope, {
      ...completeSearch,
      supplierId: 'metro',
      status: 'failed',
      returned: 0
    })
    expect(() =>
      resumed.completeArticle('products', scope, {
        ...conclusion,
        outcome: 'needs-review',
        incompleteReason: 'Le catalogue ne répond pas.'
      })
    ).toThrow()
    resumed.recordSupplierSearch('products', scope, { ...completeSearch, supplierId: 'metro' })
    resumed.completeArticle('products', scope, conclusion)
    expect(resumed.acknowledge(delivery)).toBe(true)
    const next = resumed.delivery('products', scope)!
    resumed.recordArticleRead('products', scope, next.article.id)
    resumed.recordSupplierSearch('products', scope, {
      ...completeSearch,
      supplierId: 'halal-food-service'
    })
    resumed.recordSupplierSearch('products', scope, {
      ...completeSearch,
      supplierId: 'metro',
      status: 'partial'
    })
    const partial = { ...conclusion, articleId: next.article.id, outcome: 'needs-review' as const }
    expect(() => resumed.completeArticle('products', scope, partial)).toThrow()
    resumed.completeArticle('products', scope, {
      ...partial,
      incompleteReason: 'Le catalogue fournisseur est partiel.'
    })
    expect(resumed.acknowledge(next)).toBe(true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('persists incomplete work and retry errors across restarts without falsely completing its article', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-product-review-retry-'))
  try {
    const review = prepare(root)
    const delivery = review.delivery('products', scope)!
    review.dispatched(delivery, {
      sessionId: 'native',
      clientMessageId: 'message',
      fingerprint: 'prompt'
    })
    expect(review.progress('products', scope)?.activeArticleId).toBe(delivery.article.id)
    review.interrupted(delivery, 'La lecture du catalogue a échoué.')
    const reopened = new SupplierStorage(root, suppliers).restaurantStore.productReview
    expect(reopened.progress('products', scope)).toMatchObject({
      activeArticleId: null,
      completed: 0,
      pending: 2,
      retrying: 1,
      items: expect.arrayContaining([
        expect.objectContaining({
          articleId: delivery.article.id,
          status: 'pending',
          attempts: 1,
          lastError: 'La lecture du catalogue a échoué.'
        })
      ])
    })
    expect(reopened.acknowledge(delivery)).toBe(false)
    const next = reopened.delivery('products', scope)!
    expect(next.article.id).not.toBe(delivery.article.id)
    const { scanId } = new SupplierStorage(root, suppliers).catalogueProducts.begin('metro')
    const updated = new SupplierStorage(root, suppliers)
    updated.catalogueProducts.commitPage('metro', scanId, {
      nextCursor: null,
      products: [
        {
          id: 'metro-l10',
          name: 'Lentilles',
          reference: 'M-10',
          packaging: '2 x 1 kg',
          amountCents: 600
        }
      ]
    })
    expect(
      updated.restaurantStore.productReview.completeArticle('products', scope, {
        articleId: next.article.id,
        revision: next.revision,
        outcome: 'reviewed',
        summary: 'Ancienne preuve',
        examinedSuppliers: [...scope]
      })
    ).toMatchObject({
      recorded: false,
      superseded: true,
      nextAction: 'finish-turn-and-yield-to-current-work'
    })
    expect(updated.restaurantStore.productReview.progress('products', scope)).toMatchObject({
      completed: 0,
      pending: 2,
      retrying: 0
    })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('yields obsolete or unassigned recovery turns after restart without completing the current delivery', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-product-review-obsolete-'))
  try {
    const review = prepare(root)
    const current = review.delivery('products', scope)!
    const receipt = {
      sessionId: 'native',
      clientMessageId: 'current-message',
      fingerprint: 'current-prompt'
    }
    review.dispatched(current, receipt)
    const reopened = new SupplierStorage(root, suppliers).restaurantStore.productReview
    const conclusion = {
      articleId: current.article.id,
      revision: current.revision,
      outcome: 'no-match' as const,
      summary: 'Aucune référence équivalente après recherche.',
      examinedSuppliers: [...scope]
    }
    expect(
      reopened.completeArticle('products', scope, { ...conclusion, revision: '0'.repeat(64) })
    ).toMatchObject({
      recorded: false,
      superseded: true,
      nextArticleId: current.article.id,
      nextAction: 'finish-turn-and-yield-to-current-work'
    })
    const other = reopened.articles(scope, 0, 20).find(({ id }) => id !== current.article.id)!
    expect(reopened.recordArticleRead('products', scope, String(other.id))).toMatchObject({
      superseded: true
    })
    expect(
      reopened.completeArticle('products', scope, { ...conclusion, articleId: String(other.id) })
    ).toMatchObject({ recorded: false, superseded: true })
    expect(reopened.progress('products', scope)).toMatchObject({
      completed: 0,
      pending: 2,
      activeArticleId: current.article.id
    })
    expect(reopened.delivery('products', scope)?.receipt).toEqual(receipt)
    reopened.recordArticleRead('products', scope, current.article.id)
    reopened.recordSupplierSearch('products', scope, { ...completeSearch, supplierId: 'metro' })
    reopened.recordSupplierSearch('products', scope, {
      ...completeSearch,
      supplierId: 'halal-food-service'
    })
    expect(reopened.completeArticle('products', scope, conclusion)).toMatchObject({
      recorded: true,
      articleId: current.article.id
    })
    expect(reopened.acknowledge(current)).toBe(true)
    expect(reopened.delivery('products', scope)?.article.id).toBe(other.id)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('takes an expired retry alongside fresh work and preserves an already dispatched article', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-product-review-retry-order-'))
  try {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-21T10:00:00.000Z'))
    const review = prepare(root)
    const first = review.delivery('products', scope)!
    review.interrupted(first, 'Lecture interrompue.')
    vi.setSystemTime(new Date('2026-11-21T10:02:00.000Z'))
    expect(review.delivery('products', scope)?.article.id).toBe(first.article.id)
    review.interrupted(first, 'Nouvelle interruption.')
    const fresh = review.delivery('products', scope)!
    expect(fresh.article.id).not.toBe(first.article.id)
    review.dispatched(fresh, {
      sessionId: 'native',
      clientMessageId: 'fresh-message',
      fingerprint: 'fresh-prompt'
    })
    vi.setSystemTime(new Date('2026-11-21T10:05:00.000Z'))
    const reopened = new SupplierStorage(root, suppliers).restaurantStore.productReview
    expect(reopened.delivery('products', scope)?.article.id).toBe(fresh.article.id)
  } finally {
    vi.useRealTimers()
    rmSync(root, { recursive: true, force: true })
  }
})

it('keeps a concluded article when another change renews the review and takes it into the next workflow scope', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-product-review-stable-'))
  try {
    const review = prepare(root)
    const delivery = review.delivery('products', scope)!
    review.recordArticleRead('products', scope, delivery.article.id)
    for (const supplierId of scope) {
      review.recordSupplierSearch('products', scope, { ...completeSearch, supplierId })
    }
    review.completeArticle('products', scope, {
      articleId: delivery.article.id,
      revision: delivery.revision,
      outcome: 'no-match',
      summary: 'Aucune référence équivalente.',
      examinedSuppliers: [...scope]
    })
    expect(review.acknowledge(delivery)).toBe(true)
    const storage = new SupplierStorage(root, suppliers)
    const { scanId } = storage.catalogueProducts.begin('metro')
    storage.catalogueProducts.commitPage('metro', scanId, {
      nextCursor: null,
      products: [{ id: 'metro-l10', name: 'Lentilles', reference: 'M-10', packaging: '2 x 1 kg' }]
    })
    const renewed = storage.restaurantStore.productReview
    expect(renewed.progress('products', scope)).toMatchObject({ completed: 1, pending: 1 })
    expect(renewed.delivery('products', scope)?.article.id).not.toBe(delivery.article.id)
    const db = new Database(join(root, 'suppliers.sqlite3'))
    try {
      db.prepare(`UPDATE restaurantProductReviewArticles
        SET scope = json_set(scope, '$[0]', 4)`).run()
    } finally {
      db.close()
    }
    expect(
      new SupplierStorage(root, suppliers).restaurantStore.productReview.progress('products', scope)
    ).toMatchObject({ completed: 1, pending: 1 })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

function concludeFirstArticle(root: string, outcome: 'reviewed' | 'no-match' = 'reviewed'): string {
  const review = prepare(root)
  const delivery = review.delivery('products', scope)!
  review.recordArticleRead('products', scope, delivery.article.id)
  for (const supplierId of scope) {
    review.recordSupplierSearch('products', scope, { ...completeSearch, supplierId })
  }
  review.completeArticle('products', scope, {
    articleId: delivery.article.id,
    revision: delivery.revision,
    outcome,
    summary: 'Référence exacte liée.',
    examinedSuppliers: [...scope]
  })
  expect(review.acknowledge(delivery)).toBe(true)
  return delivery.article.id
}

function editReviewRows(root: string, sql: string): void {
  const db = new Database(join(root, 'suppliers.sqlite3'))
  try {
    db.prepare(sql).run()
  } finally {
    db.close()
  }
}

it('reopens a conclusion recorded without its evidence once the review is renewed', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-product-review-legacy-'))
  try {
    concludeFirstArticle(root)
    const db = new Database(join(root, 'suppliers.sqlite3'))
    try {
      db.prepare('UPDATE restaurantProductReviewArticles SET evidence = NULL').run()
    } finally {
      db.close()
    }
    const storage = new SupplierStorage(root, suppliers)
    const { scanId } = storage.catalogueProducts.begin('metro')
    storage.catalogueProducts.commitPage('metro', scanId, {
      nextCursor: null,
      products: [{ id: 'metro-l10', name: 'Lentilles', reference: 'M-10', packaging: '2 x 1 kg' }]
    })
    expect(storage.restaurantStore.productReview.progress('products', scope)).toMatchObject({
      completed: 0,
      pending: 2
    })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('reopens concluded articles when the owner changes the replacement rules', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-product-review-rules-'))
  try {
    concludeFirstArticle(root)
    new SupplierStorage(root, suppliers).restaurantStore.setReplacementRules({
      brand: 'same-brand',
      size: 'same-size'
    })
    expect(
      new SupplierStorage(root, suppliers).restaurantStore.productReview.progress('products', scope)
    ).toMatchObject({ completed: 0, pending: 2 })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('searches a concluded article only at a catalogue supplier added since its review', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-product-review-added-supplier-'))
  try {
    concludeFirstArticle(root)
    const widened = [...scope, 'grossiste-ajoute'] as const
    const review = new SupplierStorage(root, suppliers).restaurantStore.productReview
    expect(review.progress('products', scope, widened)).toMatchObject({ completed: 0 })
    const delivery = review.delivery('products', scope, widened)!
    expect(delivery.remainingSuppliers).toEqual(['grossiste-ajoute'])
    review.recordArticleRead('products', scope, delivery.article.id, undefined, widened)
    review.recordSupplierSearch(
      'products',
      scope,
      { ...completeSearch, supplierId: 'grossiste-ajoute' },
      widened
    )
    expect(
      review.completeArticle(
        'products',
        scope,
        {
          articleId: delivery.article.id,
          revision: delivery.revision,
          outcome: 'no-match',
          summary: 'Aucune nouvelle référence.',
          examinedSuppliers: ['grossiste-ajoute']
        },
        widened
      )
    ).toMatchObject({ recorded: true })
    const concluded = review
      .progress('products', scope, widened)
      ?.items.find((item) => item.articleId === delivery.article.id)
    expect(concluded).toMatchObject({
      status: 'reviewed',
      summary: 'Référence exacte liée.\nAucune nouvelle référence.'
    })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('keeps a reopened conclusion over an earlier supplier list and restores it once the added supplier leaves', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-product-review-supplier-shrink-'))
  try {
    concludeFirstArticle(root)
    const db = new Database(join(root, 'suppliers.sqlite3'))
    try {
      db.prepare(`INSERT INTO restaurantProductReviewArticles
        (scope, productId, revision, evidence, outcome, summary, examinedSuppliers, completedAt)
        SELECT json_set(scope, '$[2]', json('["metro"]')), productId, revision, evidence,
          'needs-review', 'Liste plus ancienne.', '["metro"]', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        FROM restaurantProductReviewArticles WHERE completedAt IS NOT NULL`).run()
    } finally {
      db.close()
    }
    const widened = [...scope, 'grossiste-ajoute'] as const
    const review = new SupplierStorage(root, suppliers).restaurantStore.productReview
    review.progress('products', scope, widened)
    expect(review.progress('products', scope, widened)).toMatchObject({ completed: 0 })
    expect(review.delivery('products', scope, widened)?.remainingSuppliers).toEqual([
      'grossiste-ajoute'
    ])
    const restored = review.progress('products', scope)
    expect(restored).toMatchObject({ completed: 1, pending: 1 })
    expect(restored?.items.find((item) => item.status !== 'pending')).toMatchObject({
      status: 'reviewed',
      summary: 'Référence exacte liée.'
    })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('restores a conclusion reopened before its conclusion date was recorded', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-product-review-undated-'))
  try {
    concludeFirstArticle(root)
    const widened = [...scope, 'grossiste-ajoute'] as const
    const review = new SupplierStorage(root, suppliers).restaurantStore.productReview
    expect(review.progress('products', scope, widened)).toMatchObject({ completed: 0 })
    editReviewRows(root, 'UPDATE restaurantProductReviewArticles SET concludedAt = NULL')
    expect(review.progress('products', scope)).toMatchObject({ completed: 1, pending: 1 })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('searches a reopened no-match at every supplier once it is due again', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-product-review-due-no-match-'))
  try {
    const articleId = concludeFirstArticle(root, 'no-match')
    const widened = [...scope, 'grossiste-ajoute'] as const
    const review = new SupplierStorage(root, suppliers).restaurantStore.productReview
    expect(review.progress('products', scope, widened)).toMatchObject({ completed: 0 })
    editReviewRows(
      root,
      "UPDATE restaurantProductReviewArticles SET concludedAt = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-31 days')"
    )
    const delivery = review.delivery('products', scope, widened)!
    expect(delivery.article.id).toBe(articleId)
    expect(delivery.remainingSuppliers).toBeUndefined()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
