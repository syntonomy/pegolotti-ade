import { expect, it } from 'vitest'
import { reusableEasyCmdCartProof } from './connector-easycmd-activation'
import type { ActiveConnectorDelivery } from './connector-activation-record'
import type { PegolottiConnectorReceipt } from '../../shared/pegolotti-maintenance-validation'

const manifest = {
  version: 4 as const,
  protocol: 'easycmd' as const,
  name: 'Khadispal',
  origin: 'https://grossiste.example.com',
  orderDraft: true as const
}
const active: ActiveConnectorDelivery = {
  id: 'connector-0123456789abcdef',
  manifest,
  verifiedAccountKey: 'account-one',
  dispatchId: 'bundled:task_111111111111',
  commit: 'previous'
}
const receipt: PegolottiConnectorReceipt = {
  status: 'activated',
  commit: 'previous',
  supplierId: 'connector-0123456789abcdef',
  portalProof: {
    source: 'portal',
    protocol: 'easycmd',
    accountKey: 'account-one',
    session: 'verified',
    catalogue: 'sample-verified',
    orderEntry: 'editable-draft',
    orderDraft: {
      source: 'native-observation',
      form: 'editable-with-separate-submit',
      routes: 'verified',
      cart: { operations: ['read', 'add', 'set-quantity', 'restore'], restored: true }
    }
  }
}

it('reuses the restored probe of the active connector on the same account instead of writing again', async () => {
  const read = async (dispatchId: string) =>
    dispatchId === 'bundled:task_111111111111' ? receipt : null
  expect(await reusableEasyCmdCartProof(read, active, manifest, 'account-one')).toEqual({
    operations: ['read', 'add', 'set-quantity', 'restore'],
    restored: true,
    accountKey: 'account-one'
  })
  expect(await reusableEasyCmdCartProof(read, active, manifest, 'account-two')).toBeNull()
})
