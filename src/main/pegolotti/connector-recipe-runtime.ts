import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiCartChange, PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import type { SupplierAdapter } from './supplier-adapter'
import { PegolottiService } from './index'
import { registerInMemorySupplierCatalogue } from './supplier-catalogue-cadence'

export function waitForConnectorRecipeChange<T>(
  updates: EventEmitter,
  check: () => T | undefined | Promise<T | undefined>
): Promise<T> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(deadline)
      updates.off('change', inspect)
    }
    const inspectCurrent = async () => {
      try {
        const result = await check()
        if (result !== undefined) {
          cleanup()
          resolve(result)
        }
      } catch (error) {
        cleanup()
        reject(error)
      }
    }
    const inspect = (): void => {
      void inspectCurrent()
    }
    const deadline = setTimeout(() => {
      cleanup()
      reject(new Error('La collecte de recette n’a pas abouti.'))
    }, 30_000)
    updates.on('change', inspect)
    void inspect()
  })
}

export async function withConnectorRecipe<Result>(
  adapter: SupplierAdapter,
  verify: (service: PegolottiService, updates: EventEmitter) => Promise<Result>
): Promise<Result> {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-connector-recipe-'))
  const updates = new EventEmitter()
  const releaseCadence = registerInMemorySupplierCatalogue(adapter.catalogue)
  let service: PegolottiService | undefined
  try {
    service = new PegolottiService(root, [adapter], () => updates.emit('change'))
    await service.start()
    return await verify(service, updates)
  } finally {
    service?.stop()
    releaseCadence()
    await rm(root, { recursive: true, force: true })
  }
}

type CartContent = readonly (readonly [string, string, number])[]
export type ConnectorCartRecipeStep = { action: PegolottiCartChange; expected: CartContent }

function cartContent(cart: PegolottiSupplierCart): CartContent {
  return cart.lines.map(({ id, productId, quantity }) => [id, productId, quantity])
}

export async function verifyConnectorRecipeCart(
  service: PegolottiService,
  id: PegolottiLiveSupplierId,
  initial: CartContent,
  steps: readonly ConnectorCartRecipeStep[]
): Promise<PegolottiCartChange['kind'][]> {
  assert.deepEqual(cartContent(await service.commerce.readCart(id)), initial)
  let before = initial
  for (const { action, expected } of steps) {
    const proposal = await service.commerce.prepareCartChange(id, action)
    assert.deepEqual(cartContent(await service.commerce.readCart(id)), before)
    await service.commerce.confirmCartChange(proposal.intentId)
    assert.deepEqual(cartContent(await service.commerce.readCart(id)), expected)
    before = expected
  }
  return steps.map(({ action }) => action.kind)
}
