import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { PegolottiLogStore } from './pegolotti-logs'
import type { SupplierAdapter } from './supplier-adapter'
import { SupplierCommerce } from './supplier-commerce'
import { ConnectorResponseContractError } from './connector-response-contract-error'
import { SupplierPortalContractError, supplierFailureLog } from './supplier-failure-log'
import { SupplierStorage } from './supplier-storage'

it('persists only typed diagnoses and groups repeat supplier failures after reopen', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-logs-'))
  try {
    const halal: SupplierAdapter = {
      id: 'halal-food-service',
      name: 'Halal Food Service',
      description: '',
      verifyAccount: async () => 'account-internal',
      catalogue: async () => ({
        products: [{ id: '125', name: 'Farine' }],
        nextCursor: null,
        incomplete: true,
        missingProducts: 2,
        progress: { inspected: 3, expected: 3 }
      })
    }
    const metro: SupplierAdapter = {
      id: 'metro',
      name: 'METRO',
      description: '',
      verifyAccount: async () => 'account-internal',
      catalogue: async () => {
        throw new SupplierPortalContractError('private-response-value')
      }
    }
    const products = new SupplierStorage(root, [halal, metro]).catalogueProducts
    const start = (journal: PegolottiLogStore) =>
      new SupplierCommerce(
        products,
        (id) => (id === 'metro' ? metro : halal),
        async () => 'account-internal',
        undefined,
        journal.report
      )
    const journal = new PegolottiLogStore(root, '42.0.0')
    const commerce = start(journal)
    await commerce.beginImport('halal-food-service')
    await commerce.beginImport('metro')
    await vi.waitFor(() => {
      expect(commerce.isBusy('halal-food-service')).toBe(false)
      expect(commerce.isBusy('metro')).toBe(false)
    })
    expect(
      (await commerce.list('halal-food-service', '', 0, 4)).products.map(({ id }) => id)
    ).toEqual(['125'])
    expect(journal.list({ supplierId: 'halal-food-service', category: 'incident' }).items).toEqual(
      []
    )
    expect(journal.list({ supplierId: 'halal-food-service' }).items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          category: 'warning',
          code: 'product-unavailable',
          occurrences: 2
        })
      ])
    )
    const first = journal.list({ category: 'incident' }).items[0]!
    expect(first).toMatchObject({
      category: 'incident',
      code: 'incompatible-response',
      httpStatus: null,
      occurrences: 1
    })

    const reopened = new PegolottiLogStore(root, '42.0.0')
    const retry = start(reopened)
    await retry.beginImport('metro')
    await vi.waitFor(() => expect(retry.isBusy('metro')).toBe(false))
    const incidents = reopened.list({ category: 'incident', operation: 'catalogue' }).items
    expect(incidents).toHaveLength(1)
    expect(incidents[0]).toMatchObject({ id: first.id, occurrences: 2, supplierId: 'metro' })
    expect(JSON.stringify(incidents)).not.toContain('private-response-value')
    expect(new PegolottiLogStore(join(root, 'other-profile'), '42.0.0').list({}).items).toEqual([])

    const invoiceFailure = {
      supplierId: 'metro',
      code: 'invoice-unreadable',
      operation: 'invoice-analysis'
    } as const
    reopened.report({ ...invoiceFailure, invoiceId: 'metro-invoice-1' })
    reopened.report({ ...invoiceFailure, invoiceId: 'metro-invoice-2' })
    const [invoiceIncident] = reopened.list({ operation: 'invoice-analysis' }).items
    expect(reopened.list({ id: invoiceIncident.id }).items).toEqual([
      expect.objectContaining({ occurrences: 2, lastInvoiceId: 'metro-invoice-2' })
    ])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('filters by the last occurrence in the selected period without dropping grouped errors', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-log-period-'))
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const journal = new PegolottiLogStore(root, '42.0.0')
    const older = {
      code: 'temporary-unavailable',
      operation: 'invoice-download',
      supplierId: 'bullays'
    } as const
    vi.setSystemTime(new Date('2026-11-12T10:00:00.000Z'))
    journal.report(older)
    vi.setSystemTime(new Date('2026-11-22T10:00:00.000Z'))
    journal.report({ ...older, supplierId: 'metro' })

    expect(journal.list({ periodDays: 7 }).items.map(({ supplierId }) => supplierId)).toEqual([
      'metro'
    ])
    expect(journal.list({ supplierId: 'bullays', periodDays: 7 }).items).toEqual([])
    journal.report(older)
    expect(journal.list({ supplierId: 'bullays', periodDays: 7 }).items).toEqual([
      expect.objectContaining({
        firstAt: '2026-11-12T10:00:00.000Z',
        lastAt: '2026-11-22T10:00:00.000Z',
        occurrences: 2
      })
    ])
  } finally {
    vi.useRealTimers()
    await rm(root, { recursive: true, force: true })
  }
})

it('preserves a native catalogue review proof without attributing it to the user', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-agent-review-'))
  try {
    const journal = new PegolottiLogStore(root, '42.0.0')
    const proof = {
      taskId: 'task_111111111111',
      dispatchId: 'ctx_222222222222',
      query: 'fr11',
      scanId: '550e8400-e29b-41d4-a716-446655440000',
      productIds: ['125:0'],
      observedAt: '2026-12-08T10:00:00.000Z',
      commit: 'sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      origin: 'https://supplier.example.com'
    }
    const incident = journal.recordConnectorReview({
      supplierId: 'connector-0123456789abcdef',
      reason: 'Le format publié est absent du produit importé.',
      replacesDispatchId: 'ctx_222222222222',
      origin: { source: 'agent', proof }
    })
    const persisted = new PegolottiLogStore(root, '42.0.0').get(incident.id)!
    expect(persisted).toMatchObject({
      httpStatus: null,
      connectorReview: {
        source: 'agent',
        reason: 'Le format publié est absent du produit importé.',
        replacesDispatchId: 'ctx_222222222222',
        proof
      }
    })
    const user = journal.recordConnectorReview({
      supplierId: 'connector-0123456789abcdef',
      reason: 'Vérifier le tarif en livraison.',
      replacesDispatchId: 'ctx_222222222222'
    })
    expect(new PegolottiLogStore(root, '42.0.0').get(user.id)?.connectorReview).toMatchObject({
      source: 'user',
      reason: 'Vérifier le tarif en livraison.'
    })
    expect(persisted.connectorReview?.id).not.toBe(user.connectorReview?.id)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('closes an episode once the operation succeeds and shows a repeated problem once across builds', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-log-episodes-'))
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const login = { code: 'login-required', operation: 'connection', supplierId: 'metro' } as const
    vi.setSystemTime(new Date('2026-12-09T10:00:00.000Z'))
    new PegolottiLogStore(root, '41.0.0').report(login)
    vi.setSystemTime(new Date('2026-12-10T10:00:00.000Z'))
    const journal = new PegolottiLogStore(root, '42.0.0')
    journal.report(login)
    journal.report({ code: 'temporary-unavailable', operation: 'catalogue', supplierId: 'metro' })

    expect(journal.list({ resolution: 'open', operation: 'connection' }).items).toEqual([
      expect.objectContaining({
        build: '42.0.0',
        firstAt: '2026-12-09T10:00:00.000Z',
        occurrences: 2
      })
    ])

    vi.setSystemTime(new Date('2026-12-10T11:00:00.000Z'))
    journal.report({
      succeeded: ['connection'],
      supplierId: 'metro',
      startedAt: '2026-12-10T10:59:00.000Z'
    })
    expect(journal.list({ resolution: 'open' }).items.map(({ operation }) => operation)).toEqual([
      'catalogue'
    ])
    expect(journal.list({ resolution: 'resolved' }).items).toEqual([
      expect.objectContaining({ build: '42.0.0', resolvedAt: '2026-12-10T11:00:00.000Z' }),
      expect.objectContaining({ build: '41.0.0', resolvedAt: '2026-12-10T11:00:00.000Z' })
    ])

    vi.setSystemTime(new Date('2026-12-11T09:00:00.000Z'))
    journal.report(login)
    const [reopened] = journal.list({ resolution: 'open', operation: 'connection' }).items
    expect(reopened).toMatchObject({ firstAt: '2026-12-11T09:00:00.000Z', occurrences: 1 })
    expect(reopened?.resolvedAt).toBeUndefined()
  } finally {
    vi.useRealTimers()
    await rm(root, { recursive: true, force: true })
  }
})

it('closes sign-in requests on reconnection, an unreadable invoice on its own proof, and all on archive', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-log-closures-'))
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const journal = new PegolottiLogStore(root, '42.0.0')
    const open = (supplierId: 'metro' | 'promocash') =>
      journal.list({ resolution: 'open', supplierId }).items.map(({ code }) => code)
    vi.setSystemTime(new Date('2026-12-10T10:00:00.000Z'))
    journal.report({ code: 'login-required', operation: 'collection', supplierId: 'metro' })
    journal.report({
      code: 'invoice-unreadable',
      operation: 'invoice-analysis',
      supplierId: 'metro',
      invoiceId: 'invoice-1'
    })
    journal.report({ code: 'operation-failed', operation: 'catalogue', supplierId: 'promocash' })
    vi.setSystemTime(new Date('2026-12-10T11:00:00.000Z'))
    const startedAt = '2026-12-10T10:30:00.000Z'

    journal.report({ succeeded: ['connection'], supplierId: 'metro', startedAt })
    journal.report({
      succeeded: ['invoice-analysis'],
      supplierId: 'metro',
      startedAt,
      invoiceId: 'invoice-2'
    })
    expect(open('metro')).toEqual(['invoice-unreadable'])

    journal.report({
      succeeded: ['invoice-analysis'],
      supplierId: 'metro',
      startedAt,
      invoiceId: 'invoice-1'
    })
    journal.report({ succeeded: [], supplierId: 'promocash', startedAt, retired: true })
    expect(open('metro')).toEqual([])
    expect(open('promocash')).toEqual([])
  } finally {
    vi.useRealTimers()
    await rm(root, { recursive: true, force: true })
  }
})

it('keeps cart writes out of the open episodes while counting each write', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-logs-'))
  try {
    const journal = new PegolottiLogStore(root, '42.0.0')
    journal.report({ code: 'cart-changed', operation: 'cart', supplierId: 'metro' })
    journal.report({ code: 'cart-changed', operation: 'cart', supplierId: 'metro' })
    expect(journal.list({ resolution: 'open' }).items).toEqual([])
    expect(journal.list({}).items).toEqual([
      expect.objectContaining({
        code: 'cart-changed',
        occurrences: 2,
        resolvedAt: expect.any(String)
      })
    ])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('records only the safe key paths of an incompatible connector response', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-logs-'))
  try {
    const journal = new PegolottiLogStore(root, '42.0.0')
    const failure = new ConnectorResponseContractError(
      'catalogue',
      '/api/products',
      'https://grossiste.example',
      undefined,
      { products: [{ sku: 'private-sku', price: 12 }], secretKey: 'private-value' }
    )
    journal.report({
      ...supplierFailureLog(failure),
      operation: 'catalogue',
      supplierId: 'connector-0123456789abcdef'
    })
    const [incident] = new PegolottiLogStore(root, '42.0.0').list({ category: 'incident' }).items
    expect(incident?.responseShape).toEqual([
      { path: ['products'], type: 'array' },
      { path: ['products', '[]'], type: 'object' },
      { path: ['products', '[]', 'price'], type: 'integer' },
      { path: ['products', '[]', 'sku'], type: 'string' }
    ])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
