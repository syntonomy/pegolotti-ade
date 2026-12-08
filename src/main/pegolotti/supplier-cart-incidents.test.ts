import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import type { SupplierAdapter } from './supplier-adapter'
import { SupplierCommerce } from './supplier-commerce'
import { SupplierCatalogueProducts } from './supplier-catalogue-products'
import { initializeSupplierSchema } from './supplier-schema'
import { PegolottiLogStore } from './pegolotti-logs'
import { repairableConnectorIncident } from './connector-repair-task'
import { SupplierPortalContractError, SupplierPortalTransportError } from './supplier-failure-log'

it('records read and mutation contract failures as native repair incidents while keeping transport failures transient', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-cart-incidents-'))
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    const id = 'connector-0123456789abcdef'
    db.prepare('INSERT INTO suppliers(id) VALUES (?)').run(id)
    const logs = new PegolottiLogStore(root, '1.0.0')
    const products = new SupplierCatalogueProducts((work) => work(db))
    let mode: 'read' | 'change' | 'transport' = 'read'
    const adapter: SupplierAdapter = {
      id,
      name: 'Fournisseur',
      description: '',
      cart: {
        read: async () => {
          if (mode === 'read') {
            throw new SupplierPortalContractError('program-execution-failed')
          }
          if (mode === 'transport') {
            throw new SupplierPortalTransportError('Le portail ne répond pas.')
          }
          return {
            supplierId: id,
            lines: [{ id: 'line-20', productId: '20', name: 'Tiramisu', quantity: 10 }]
          }
        },
        change: async () => {
          throw new SupplierPortalContractError('program-execution-failed')
        }
      }
    }
    const commerce = new SupplierCommerce(
      products,
      () => adapter,
      async () => 'verified-account',
      undefined,
      logs.report
    )
    await expect(commerce.readCatalogueCart(id, 'profile')).rejects.toBeInstanceOf(
      SupplierPortalContractError
    )
    mode = 'change'
    await expect(
      commerce.setCatalogueCartQuantity(
        id,
        { lineId: 'line-20', quantity: 15 },
        'profile',
        () => {}
      )
    ).rejects.toBeInstanceOf(SupplierPortalContractError)
    const incidents = logs.list({ category: 'incident', supplierId: id }).items
    expect(incidents).toHaveLength(1)
    const incident = incidents[0]!
    expect(incident).toMatchObject({
      code: 'incompatible-response',
      operation: 'collection',
      supplierId: 'connector-0123456789abcdef',
      occurrences: 2,
      httpStatus: null
    })
    expect(repairableConnectorIncident(incident)).toBe(true)
    mode = 'transport'
    await expect(commerce.readCatalogueCart(id, 'profile')).rejects.toBeInstanceOf(
      SupplierPortalTransportError
    )
    expect(logs.list({ category: 'warning', supplierId: id }).items).toMatchObject([
      { code: 'temporary-unavailable', operation: 'collection' }
    ])
    expect(logs.incidentIds()).toEqual([incident.id])
  } finally {
    db.close()
    await rm(root, { recursive: true, force: true })
  }
})
