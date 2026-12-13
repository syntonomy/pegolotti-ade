import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { PegolottiService } from './index'
import { SupplierStorage } from './supplier-storage'
import type { SupplierAdapter, SupplierOrder } from './supplier-adapter'

it.each(['collection', 'cart'] as const)(
  'excludes a conflicting operation while %s owns the supplier and retains a confirmed cancellation',
  async (first) => {
    const root = await mkdtemp(join(tmpdir(), 'pegolotti-cart-collection-'))
    const supplierId = 'connector-1111111111111111'
    const enteredCollection = Promise.withResolvers<void>()
    const releaseCollection = Promise.withResolvers<void>()
    const enteredCart = Promise.withResolvers<void>()
    const releaseCart = Promise.withResolvers<void>()
    const pendingOrder: SupplierOrder = {
      id: 'CM000041',
      reference: 'CM000041',
      source: 'portal',
      status: 'En attente',
      orderedOn: '2026-12-09',
      totalCents: 500,
      currency: 'EUR',
      detailsStatus: 'available',
      lines: []
    }
    let pending = true
    let holdCollection = false
    let service: PegolottiService | undefined
    const jobs: Promise<unknown>[] = []
    const readCart = async () => ({
      supplierId,
      lines: pending
        ? [{ id: 'line-41', productId: 'bread', name: 'Pain', quantity: 1, amountCents: 500 }]
        : []
    })
    const adapter: SupplierAdapter = {
      id: supplierId,
      name: 'Fournisseur',
      description: '',
      orderHistory: true,
      orderSource: 'portal',
      verifyAccount: async () => 'linked-account',
      collect: async () => {
        const orders = pending ? [pendingOrder] : []
        if (holdCollection) {
          enteredCollection.resolve()
          await releaseCollection.promise
        }
        return { prices: [], invoices: [], orders }
      },
      cart: {
        read: readCart,
        change: async (_account, change, _product, _expected, authorize) => {
          await authorize?.()
          if (change.kind !== 'remove') {
            throw new Error('Unsupported fixture change')
          }
          enteredCart.resolve()
          await releaseCart.promise
          pending = false
          if (!service) {
            throw new Error('Missing fixture service')
          }
          await service.forgetCancelledPortalOrder(supplierId, 'linked-account', 'CM000041')
          return readCart()
        }
      }
    }
    new SupplierStorage(root, [adapter]).bindAccount(supplierId, 'linked-account')
    service = new PegolottiService(root, [adapter])
    try {
      await service.sync(supplierId)
      const prepare = () =>
        service!.commerce.prepareCartChange(supplierId, { kind: 'remove', lineId: 'line-41' })
      if (first === 'collection') {
        holdCollection = true
        const collecting = service.sync(supplierId)
        jobs.push(collecting)
        await enteredCollection.promise
        await expect(service.commerce.readCart(supplierId)).resolves.toMatchObject({
          lines: [{ id: 'line-41', quantity: 1 }]
        })
        const intent = await prepare()
        releaseCart.resolve()
        await expect(service.commerce.confirmCartChange(intent.intentId)).rejects.toThrow()
        releaseCollection.resolve()
        await collecting
        const next = await prepare()
        await service.commerce.confirmCartChange(next.intentId)
      } else {
        const intent = await prepare()
        const changing = service.commerce.confirmCartChange(intent.intentId)
        jobs.push(changing)
        await enteredCart.promise
        await expect(service.sync(supplierId)).rejects.toThrow()
        await expect(
          service.runSupplierCollection(supplierId, 'scheduled-during-cart', 'scheduled')
        ).resolves.toBeNull()
        releaseCart.resolve()
        await changing
        await service.sync(supplierId)
      }
      expect((await service.snapshot()).orders).toEqual([])
    } finally {
      releaseCollection.resolve()
      releaseCart.resolve()
      await Promise.allSettled(jobs)
      service.stop()
      await rm(root, { recursive: true, force: true })
    }
  }
)
