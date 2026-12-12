import { expect, it } from 'vitest'
import { easyCmdInvoiceChannel, reusableEasyCmdCartProof } from './connector-easycmd-activation'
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
      cart: {
        operations: ['read', 'add', 'set-quantity', 'restore'],
        restored: true,
        verifiedAt: 1_000_000,
        build: 'a1b2c3d4e5f6'
      }
    }
  }
}

it('reuses only a recent restored probe made by the same build on the same account', async () => {
  const read = async (dispatchId: string) =>
    dispatchId === 'bundled:task_111111111111' ? receipt : null
  const same = { build: 'a1b2c3d4e5f6', now: 1_000_000 + 60_000 }
  expect(await reusableEasyCmdCartProof(read, active, manifest, 'account-one', same)).toEqual({
    operations: ['read', 'add', 'set-quantity', 'restore'],
    restored: true,
    accountKey: 'account-one',
    verifiedAt: 1_000_000
  })
  expect(await reusableEasyCmdCartProof(read, active, manifest, 'account-two', same)).toBeNull()
  expect(
    await reusableEasyCmdCartProof(read, active, manifest, 'account-one', {
      ...same,
      build: 'ffffffffffff'
    })
  ).toBeNull()
  expect(
    await reusableEasyCmdCartProof(read, active, manifest, 'account-one', {
      ...same,
      build: null
    })
  ).toBeNull()
  expect(
    await reusableEasyCmdCartProof(read, active, manifest, 'account-one', {
      ...same,
      now: 1_000_000 + 8 * 24 * 60 * 60 * 1000
    })
  ).toBeNull()
})

it('records why Easy CMD served no invoice only from complete probes', () => {
  const evidence = {
    status: 'not-observed' as const,
    listings: [],
    detailLinks: 0,
    orderLists: { pending: 'latest' as const, validated: 'latest' as const },
    failedOrderProbes: [],
    failedInvoiceProbes: 0,
    pdfLessInvoiceLinks: 0
  }
  expect(easyCmdInvoiceChannel(evidence)).toBe('no-section-found')
  expect(
    easyCmdInvoiceChannel({
      ...evidence,
      status: 'incomplete',
      listings: ['/mes-factures'],
      failedInvoiceProbes: 3,
      pdfLessInvoiceLinks: 3
    })
  ).toBe('links-without-pdf')
  expect(
    easyCmdInvoiceChannel({
      ...evidence,
      status: 'incomplete',
      listings: ['/mes-factures'],
      failedInvoiceProbes: 1
    })
  ).toBeUndefined()
  expect(
    easyCmdInvoiceChannel({ ...evidence, status: 'incomplete', failedOrderProbes: ['validated'] })
  ).toBeUndefined()
  expect(easyCmdInvoiceChannel(null)).toBeUndefined()
})
