import { describe, expect, it } from 'vitest'
import {
  pegolottiDeclarativeSupplierManifestSchema,
  pegolottiEasyCmdSupplierManifestSchema
} from '../../shared/pegolotti-connector-manifest'
import type { PegolottiConnectorRecipeProof } from '../../shared/pegolotti-connector-recipe-proof'
import { connectorActivationRejection } from './connector-activation-record'
import { recoveryManifest } from './connector-cart-workflow-recovery.test-fixture'
import { connectorManifestOrderEntry } from './connector-ordering-capability'

const identity = { taskId: 'task-1', dispatchId: 'dispatch-1', commit: 'abc123' }
const proof: PegolottiConnectorRecipeProof = {
  source: 'fixture',
  session: 'verified',
  catalogue: ['references', 'prices', 'pagination'],
  invoices: { mode: 'manual', reason: 'Pas de PDF.' },
  orders: 'portal',
  cart: ['read', 'add', 'set-quantity', 'remove']
}

describe('connector ordering capability', () => {
  it('maps every connector family onto one order entry', () => {
    const easyCmd = {
      version: 4,
      protocol: 'easycmd',
      name: 'Grossiste',
      origin: 'https://cmd.example.com'
    }
    expect(connectorManifestOrderEntry(recoveryManifest)).toBe('cart')
    expect(connectorManifestOrderEntry(pegolottiEasyCmdSupplierManifestSchema.parse(easyCmd))).toBe(
      'unavailable'
    )
    expect(
      connectorManifestOrderEntry(
        pegolottiEasyCmdSupplierManifestSchema.parse({ ...easyCmd, orderDraft: true })
      )
    ).toBe('direct-order')
  })

  it('lets a declarative connector declare direct order and activates it only with that proof', () => {
    const direct = pegolottiDeclarativeSupplierManifestSchema.parse({
      ...recoveryManifest,
      orderEntry: 'direct-order'
    })
    expect(connectorManifestOrderEntry(direct)).toBe('direct-order')
    expect(connectorActivationRejection(direct, identity, proof)).toBe('recipe-failed')
    expect(
      connectorActivationRejection(direct, identity, { ...proof, orderEntry: 'direct-order' })
    ).toBeNull()
    expect(
      connectorActivationRejection(recoveryManifest, identity, {
        ...proof,
        orderEntry: 'direct-order'
      })
    ).toBe('recipe-failed')
  })

  it('refuses direct order on a read-only catalogue', () => {
    const parsed = pegolottiDeclarativeSupplierManifestSchema.safeParse({
      ...recoveryManifest,
      mode: 'catalogue-read-only',
      orderEntry: 'direct-order'
    })
    expect(parsed.success).toBe(false)
    expect(parsed.error?.issues.some(({ path }) => path[0] === 'orderEntry')).toBe(true)
  })
})
