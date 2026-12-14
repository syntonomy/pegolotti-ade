import { EventEmitter } from 'node:events'
import { waitForConnectorRecipeChange } from './connector-recipe-runtime'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PegolottiService } from './index'
import Database from '../sqlite/sync-database'
import { demoSuppliers } from './demo-suppliers'
import { SupplierLoginRequired, type SupplierAdapter } from './supplier-adapter'
import { SupplierStorage } from './supplier-storage'
import { writeSupplierOrders } from './supplier-orders'

describe('Pegolotti supplier collection', () => {
  let root: string
  let changes: EventEmitter
  const changed = () => changes.emit('change')
  const scheduled = (service: PegolottiService, id: string) =>
    waitForConnectorRecipeChange(changes, async () => {
      const run = (await service.readSupplierRunHistory(id))[0]
      return run?.trigger === 'scheduled' && run.status !== 'running' ? run : undefined
    })

  beforeEach(async () => {
    changes = new EventEmitter()
    root = await mkdtemp(join(tmpdir(), 'pegolotti-ade-test-'))
  })

  afterEach(async () => {
    vi.useRealTimers()
    await rm(root, { recursive: true, force: true })
  })

  it('requires a new browser session proof and discards cart changes while preserving the linked account', async () => {
    let account = 'restaurant-original'
    const cart = {
      supplierId: 'bullays' as const,
      lines: [{ id: 'line-1', productId: 'rice-5kg', name: 'Riz 5 kg', quantity: 2 }]
    }
    const adapter: SupplierAdapter = {
      id: 'bullays',
      name: 'Fournisseur de recette',
      description: '',
      verifyAccount: async () => account,
      cart: {
        read: async () => cart,
        change: async () => ({ supplierId: 'bullays', lines: [] })
      }
    }
    const service = new PegolottiService(root, [adapter], changed)
    try {
      await service.checkConnection('bullays')
      const prepared = await service.commerce.prepareCartChange('bullays', {
        kind: 'remove',
        lineId: 'line-1'
      })
      expect(await service.hasConnectedSupplierAccount('bullays')).toBe(true)

      service.invalidateSupplierBrowser()

      expect(await service.hasConnectedSupplierAccount('bullays')).toBe(false)
      expect((await service.readSupplierAutomation('bullays')).supplier.connectionStatus).toBe(
        'needs_login'
      )
      await expect(service.commerce.confirmCartChange(prepared.intentId)).rejects.toThrow()
      account = 'restaurant-other'
      await expect(service.verifyConnectorPortalAccount('bullays')).rejects.toBeInstanceOf(
        SupplierLoginRequired
      )
      account = 'restaurant-original'
      await service.verifyConnectorPortalAccount('bullays')
      expect(await service.hasConnectedSupplierAccount('bullays')).toBe(true)
    } finally {
      service.stop()
    }
  })

  it('opens a clean profile without suppliers and preserves existing purchases without a connector', async () => {
    expect((await new PegolottiService(root).snapshot()).suppliers).toEqual([])
    const historicalId = 'bullays'
    const seeded = new PegolottiService(root, [
      { id: historicalId, name: 'Grossiste de recette', description: '', orderSource: 'portal' }
    ])
    await seeded.ready
    const db = new Database(join(root, 'suppliers.sqlite3'))
    try {
      writeSupplierOrders(db, historicalId, [
        {
          id: 'order-42',
          reference: 'CMD-42',
          orderedOn: '2026-10-20',
          status: 'Validée',
          totalCents: 1890,
          detailsStatus: 'available',
          lines: [],
          currency: 'EUR'
        }
      ])
    } finally {
      db.close()
    }
    const reopened = new PegolottiService(root)
    expect(reopened.liveSupplierIds()).toEqual([])
    expect(await reopened.snapshot()).toMatchObject({
      suppliers: [{ id: historicalId, connectorArchived: true }],
      orders: [{ supplierId: historicalId, reference: 'CMD-42' }]
    })
  })

  it('coalesces simultaneous runs for one supplier while preserving both suppliers and their documents', async () => {
    const service = new PegolottiService(root, demoSuppliers, changed)
    await Promise.all([
      service.sync('demo-grossiste'),
      service.sync('demo-marche'),
      service.sync('demo-grossiste')
    ])
    const initial = await service.snapshot()
    const firstRuns = await service.readSupplierRunHistory('demo-grossiste')
    expect(firstRuns).toMatchObject([{ trigger: 'manual', status: 'done', invoiceCount: 2 }])
    expect(await service.readSupplierRun('demo-marche', firstRuns[0]!.id)).toBeNull()
    expect(initial.prices.find((price) => price.reference === 'GRO-1001')).toMatchObject({
      amountCents: 1890,
      previousAmountCents: null,
      unit: 'Sac de 10 kg',
      currency: 'EUR'
    })
    expect(initial.prices.find((price) => price.reference === 'MAR-1001')).toMatchObject({
      amountCents: 1180,
      previousAmountCents: null
    })
    const originalPdf = await readFile(await service.invoicePath('grossiste-001'))
    expect(originalPdf.toString('utf8')).toContain('GRO-2026-001')

    const reopened = new PegolottiService(root, demoSuppliers, changed)
    const next = await reopened.sync('demo-grossiste')
    expect(next.prices.find((price) => price.reference === 'GRO-1001')).toMatchObject({
      amountCents: 1950,
      previousAmountCents: 1890
    })
    expect(await reopened.priceHistory('demo-grossiste', 'GRO-1001')).toMatchObject([
      { amountCents: 1890, revision: 0, unit: 'Sac de 10 kg', currency: 'EUR' },
      { amountCents: 1950, revision: 1, unit: 'Sac de 10 kg', currency: 'EUR' }
    ])
    expect(next.prices.find((price) => price.reference === 'MAR-1001')).toEqual(
      initial.prices.find((price) => price.reference === 'MAR-1001')
    )
    expect(next.invoices.map((invoice) => invoice.id)).toEqual([
      'grossiste-002',
      'marche-001',
      'grossiste-001'
    ])
    const runs = await reopened.readSupplierRunHistory('demo-grossiste')
    expect(runs).toMatchObject([
      { trigger: 'manual', status: 'done', priceChanges: 2, invoiceCount: 0 },
      { id: firstRuns[0]!.id, trigger: 'manual', status: 'done', priceChanges: 0, invoiceCount: 2 }
    ])
    expect(await reopened.readSupplierRunHistory('demo-grossiste', 1)).toEqual(runs.slice(0, 1))
    const originalPath = await reopened.invoicePath('grossiste-001')
    expect(await readFile(originalPath)).toEqual(originalPdf)
    await writeFile(originalPath, 'unrelated file')
    await expect(reopened.invoicePath('grossiste-001')).rejects.toThrow('Un autre fichier')
    expect(await readFile(originalPath, 'utf8')).toBe('unrelated file')
    await expect(reopened.invoicePath('../unknown')).rejects.toThrow('Facture introuvable.')
  })

  it('keeps the same catalogue reference separate across suppliers and preserves each observed pack size', async () => {
    const service = new PegolottiService(root, [
      {
        ...demoSuppliers[0]!,
        collect: async (revision) => ({
          prices: [
            {
              reference: 'R-42',
              name: 'Pêches',
              unit: 'Carton',
              amountCents: revision === 0 ? 1900 : 3600,
              variant: 'Jaune',
              category: 'Fruits',
              packaging: revision === 0 ? '12 pièces' : '24 pièces',
              promotion: 'inactive'
            }
          ],
          invoices: []
        })
      },
      {
        ...demoSuppliers[1]!,
        collect: async () => ({
          prices: [{ reference: 'R-42', name: 'Pêches', unit: 'Cagette', amountCents: 2750 }],
          invoices: []
        })
      }
    ])
    await Promise.all([service.sync('demo-grossiste'), service.sync('demo-marche')])
    await service.sync('demo-grossiste')

    expect(await service.searchCatalogue('demo-grossiste', 'peches', 1)).toMatchObject({
      total: 1,
      prices: [
        {
          reference: 'R-42',
          amountCents: 3600,
          variant: 'Jaune',
          category: 'Fruits',
          packaging: '24 pièces',
          promotion: 'inactive',
          previousAmountCents: null
        }
      ]
    })
    expect(await service.searchCatalogue('demo-marche', 'R-42', 1)).toMatchObject({
      total: 1,
      prices: [{ reference: 'R-42', amountCents: 2750, packaging: null, promotion: null }]
    })
    expect(await service.priceHistory('demo-grossiste', 'R-42')).toMatchObject([
      { amountCents: 1900, packaging: '12 pièces' },
      { amountCents: 3600, packaging: '24 pièces' }
    ])
  })

  it('resumes a due opt-in monitor after restart without running the other supplier', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-19T10:00:00.000Z'))
    const service = new PegolottiService(root, demoSuppliers, changed)
    await service.start()
    await service.setMonitoring('demo-grossiste', true)
    expect((await service.snapshot()).suppliers[0]).toMatchObject({
      status: 'idle',
      nextRunAt: '2026-11-20T10:00:00.000Z'
    })
    service.stop()

    vi.setSystemTime(new Date('2026-11-20T12:00:00.000Z'))
    const reopened = new PegolottiService(root, demoSuppliers, changed)
    await reopened.start()
    try {
      await vi.advanceTimersByTimeAsync(1)
      await scheduled(reopened, 'demo-grossiste')
      const snapshot = await reopened.snapshot()
      expect(await reopened.readSupplierRunHistory('demo-grossiste')).toMatchObject([
        { trigger: 'scheduled', status: 'done' }
      ])
      expect(snapshot.suppliers[0]).toMatchObject({
        status: 'done',
        monitoring: true,
        nextRunAt: '2026-11-21T12:00:00.001Z'
      })
      expect(snapshot.suppliers[1]).toMatchObject({
        status: 'idle',
        monitoring: false,
        nextRunAt: null
      })
      await reopened.setMonitoring('demo-grossiste', false)
      await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000)
      expect((await reopened.snapshot()).prices).toEqual(snapshot.prices)
      expect(await reopened.readSupplierRunHistory('demo-grossiste')).toHaveLength(1)
    } finally {
      reopened.stop()
    }
  })

  it('journals a suspended Bullay’s monitor and resumes only after verification', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-19T10:00:00.000Z'))
    const verify = vi
      .fn<NonNullable<SupplierAdapter['verifyAccount']>>()
      .mockResolvedValue('original')
    const collect = vi.fn<NonNullable<SupplierAdapter['collect']>>().mockResolvedValue({
      prices: [],
      invoices: [],
      notice: 'Le relevé catalogue est incomplet.'
    })
    const adapter: SupplierAdapter = {
      id: 'bullays',
      name: 'Bullay’s',
      description: '',
      verifyAccount: verify,
      collect
    }
    const notify = vi.fn()
    const service = new PegolottiService(root, [adapter], (id) => {
      changed()
      notify(id)
    })
    await service.start()
    try {
      await service.checkConnection('bullays')
      await service.setMonitoring('bullays', true)
      verify.mockRejectedValue(new SupplierLoginRequired('Reconnecte-toi à Bullay’s.'))
      await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000)
      await scheduled(service, 'bullays')
      expect(await service.readSupplierAutomation('bullays')).toMatchObject({
        supplier: { monitoring: true, nextRunAt: null, connectionStatus: 'needs_login' },
        runs: [{ trigger: 'scheduled', status: 'needs_login', invoiceCount: null }]
      })
      await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000)
      expect(await service.readSupplierRunHistory('bullays')).toMatchObject([
        { status: 'needs_login' }
      ])

      verify.mockResolvedValue('original')
      await service.checkConnection('bullays')
      await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000)
      // Wait for the new run itself: the earlier scheduled run is already settled.
      await waitForConnectorRecipeChange(changes, async () => {
        const runs = await service.readSupplierRunHistory('bullays')
        return runs.length > 1 && runs[0]?.status !== 'running' ? runs : undefined
      })
      expect(await service.readSupplierRunHistory('bullays')).toMatchObject([
        { trigger: 'scheduled', status: 'partial', priceCount: 0, invoiceCount: 0 },
        { trigger: 'scheduled', status: 'needs_login' }
      ])
      expect(notify).toHaveBeenLastCalledWith('bullays')
    } finally {
      service.stop()
    }
  })

  it('keeps the existing monitoring deadline through reauthentication without repeating the first collection', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-19T10:00:00.000Z'))
    let returnFromPortal: (() => void) | undefined
    const adapter: SupplierAdapter = {
      id: 'bullays',
      name: 'Bullay’s',
      description: '',
      connect: async (onReturn) => {
        returnFromPortal = onReturn
      },
      verifyAccount: async () => 'original',
      collect: async () => ({ prices: [], invoices: [] })
    }
    const service = new PegolottiService(root, [adapter], changed)
    await service.start()
    try {
      await Promise.all([service.checkConnection('bullays'), service.checkConnection('bullays')])
      expect(await service.readSupplierRunHistory('bullays')).toMatchObject([
        { trigger: 'manual', status: 'done' }
      ])
      await service.setMonitoring('bullays', true)
      expect((await service.connect('bullays')).suppliers[0]).toMatchObject({
        monitoring: true,
        nextRunAt: '2026-11-20T10:00:00.000Z'
      })
      await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000)
      expect(await service.readSupplierRunHistory('bullays')).toHaveLength(1)

      returnFromPortal?.()
      await service.checkConnection('bullays')
      await vi.advanceTimersByTimeAsync(1)
      await scheduled(service, 'bullays')
      expect(await service.readSupplierRunHistory('bullays')).toMatchObject([
        { trigger: 'scheduled', status: 'done' },
        { trigger: 'manual', status: 'done' }
      ])
      expect((await service.snapshot()).suppliers[0]).toMatchObject({ monitoring: true })
    } finally {
      service.stop()
    }
  })

  it('reports the catalogue lock to the portal action and opens once the import settles', async () => {
    const open = vi.fn(async () => {})
    const page =
      Promise.withResolvers<Awaited<ReturnType<NonNullable<SupplierAdapter['catalogue']>>>>()
    const service = new PegolottiService(root, [
      {
        id: 'bullays',
        name: 'Bullay’s',
        description: '',
        connect: open,
        verifyAccount: async () => 'fixture-account',
        catalogue: () => page.promise
      }
    ])
    try {
      await service.checkConnection('bullays')
      expect((await service.connect('bullays')).suppliers[0]).toMatchObject({
        connectionStatus: 'connected',
        portalBusy: { kind: 'catalogue', progress: { count: 0, total: null } }
      })
      expect(open).not.toHaveBeenCalled()

      page.resolve({ products: [{ id: '1', name: 'Produit de recette' }], nextCursor: null })
      await vi.waitFor(async () => {
        expect((await service.snapshot()).suppliers[0]?.portalBusy).toBeUndefined()
      })
      expect((await service.connect('bullays')).suppliers[0]?.connectionStatus).toBe(
        'awaiting_login'
      )
      expect(open).toHaveBeenCalled()
    } finally {
      service.stop()
    }
  })

  it('imports the first order after a verified connection even if native schedule setup fails', async () => {
    const adapter: SupplierAdapter = {
      id: 'connector-0123456789abcdef',
      name: 'Fournisseur de recette',
      description: '',
      orderSource: 'portal',
      connect: async () => {},
      verifyAccount: async () => 'fixture-account',
      collect: async () => ({
        prices: [],
        invoices: [],
        orders: [
          {
            id: 'fixture-order',
            reference: 'A-128',
            orderedOn: '2026-11-20',
            status: null,
            totalCents: 625,
            currency: 'EUR',
            detailsStatus: 'available',
            source: 'portal',
            lines: [
              {
                name: 'Farine 5 kg',
                reference: 'F-5',
                quantity: 1,
                unitPriceCents: 625,
                totalCents: 625,
                taxBasis: 'HT'
              }
            ]
          }
        ]
      })
    }
    const report = vi.fn()
    const service = new PegolottiService(root, [adapter], undefined, report, async () => {
      throw new Error('Le registre des horaires est indisponible.')
    })
    try {
      const result = await service.checkConnection(adapter.id)
      expect(result.suppliers[0]).toMatchObject({ connectionStatus: 'connected', status: 'done' })
      expect(result.orders).toMatchObject([
        {
          reference: 'A-128',
          lines: [{ reference: 'F-5', quantity: 1 }]
        }
      ])
      expect(report).toHaveBeenCalledWith({
        code: 'operation-failed',
        operation: 'collection',
        supplierId: 'connector-0123456789abcdef'
      })
    } finally {
      service.stop()
    }
  })

  it('adds the journal to existing data and marks an unfinished collection as interrupted', async () => {
    const original = new PegolottiService(root, demoSuppliers, changed)
    const previous = await original.sync('demo-grossiste')
    const db = new Database(join(root, 'suppliers.sqlite3'))
    try {
      db.exec('DROP TABLE supplierRuns')
    } finally {
      db.close()
    }
    const storage = new SupplierStorage(root, demoSuppliers)
    expect(storage.runHistory('demo-grossiste', 10)).toEqual([])
    expect(storage.beginRun('demo-grossiste', 'interrupted-run-id', 'manual')).toBe(1)
    expect(storage.beginRun('demo-grossiste', 'second-run-id', 'manual')).toBeNull()
    const reopened = new PegolottiService(root, demoSuppliers, changed)
    await reopened.start()
    try {
      expect(await reopened.readSupplierRunHistory('demo-grossiste')).toMatchObject([
        { id: 'interrupted-run-id', status: 'interrupted', finishedAt: expect.any(String) }
      ])
      const recovered = await reopened.snapshot()
      expect(recovered.prices).toEqual(previous.prices)
      expect(recovered.invoices).toEqual(previous.invoices)
    } finally {
      reopened.stop()
    }
  })
})
