// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { NativeChatPegolottiOrdersCard } from '@/components/native-chat/pegolotti/NativeChatPegolottiOrdersCard'
import {
  NativeChatVisualOwnerContext,
  type NativeChatVisualOwner
} from '@/components/native-chat/media/visuals/native-chat-visual-owner'
import { useAppStore } from '@/store'
import type { PegolottiOrder } from '../../../../shared/pegolotti'
import { readPegolottiSupplierChatResult } from '../../../../shared/pegolotti-supplier-chat'
import { PegolottiOrders } from './PegolottiOrders'
import { PegolottiOrdersView } from './PegolottiOrdersView'
import { installFrenchPegolottiUi } from './pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

afterEach(cleanup)
const ordersChatOwner: NativeChatVisualOwner = {
  target: { kind: 'local' },
  sessionId: 'commandes-receipt',
  worktreeId: 'restaurant-a-orders'
}

it('opens the original invoice only for a reconstructed order', () => {
  const base = {
    supplierId: 'halal-food-service',
    orderedOn: null,
    status: null,
    totalCents: null,
    currency: 'EUR',
    detailsStatus: 'unavailable',
    lines: []
  } satisfies Omit<PegolottiOrder, 'id' | 'reference'>
  const onOpenInvoice = vi.fn()
  render(
    <PegolottiOrders
      orders={[
        { ...base, id: 'portal-order', reference: 'PORTAL-42' },
        {
          ...base,
          id: 'reconstructed-order',
          reference: 'FACTURE-18',
          source: 'invoice',
          sourceInvoiceId: 'original-hfs-pdf',
          detailsStatus: 'available',
          lines: [
            {
              name: 'Farine',
              reference: 'REF-10',
              quantity: 4,
              billingUnit: 'kg',
              unitPriceCents: 125,
              totalCents: 500,
              taxBasis: 'HT',
              sourceInvoicePage: 3
            }
          ]
        }
      ]}
      supplierNames={new Map([['halal-food-service', 'Halal Food Service']])}
      openingInvoice={null}
      orderInvoiceError={null}
      onOpenInvoice={onOpenInvoice}
    />
  )

  expect(screen.getByRole('tabpanel', { name: /PORTAL-42/ })).toBeDefined()
  expect(screen.queryByRole('button', { name: /PDF.*PORTAL-42/ })).toBeNull()
  fireEvent.mouseDown(screen.getByRole('tab', { name: /FACTURE-18/ }), { button: 0 })
  expect(screen.queryByRole('tabpanel', { name: /PORTAL-42/ })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /PDF.*FACTURE-18/ }))

  expect(onOpenInvoice).toHaveBeenCalledExactlyOnceWith(
    'original-hfs-pdf',
    undefined,
    'halal-food-service'
  )
  expect(screen.getByRole('cell', { name: '4 kg' })).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: 'Ouvrir la page 3 du PDF pour Farine' }))
  expect(onOpenInvoice).toHaveBeenLastCalledWith('original-hfs-pdf', 3, 'halal-food-service')
})

it('opens the exact supplier order when it is beyond the first page', () => {
  const template: PegolottiOrder = {
    id: 'target',
    reference: 'Commande 43 METRO',
    supplierId: 'metro',
    orderedOn: null,
    status: null,
    totalCents: null,
    currency: 'EUR',
    detailsStatus: 'unavailable',
    lines: []
  }
  render(
    <PegolottiOrdersView
      orders={[
        ...Array.from({ length: 42 }, (_, index) => ({
          ...template,
          id: `newer-${index}`,
          reference: `Commande récente ${index}`
        })),
        { ...template, supplierId: 'halal-food-service', reference: 'Commande autre fournisseur' },
        template
      ]}
      initialSupplier="metro"
      initialOrderId="target"
      supplierNames={
        new Map([
          ['metro', 'METRO'],
          ['halal-food-service', 'Halal Food Service']
        ])
      }
      openingInvoice={null}
      orderInvoiceError={null}
      onOpenInvoice={vi.fn()}
    />
  )

  expect(screen.getByRole('heading', { name: 'Commande 43 METRO' })).toBeDefined()
  expect(screen.queryByRole('tab', { name: /Commande autre fournisseur/ })).toBeNull()
})

it('opens Commandes with the received query, date and source filters', () => {
  const base: PegolottiOrder = {
    id: 'purchase-requested',
    supplierId: 'metro',
    reference: 'BC 41',
    orderedOn: '2026-10-31',
    source: 'invoice',
    status: null,
    totalCents: null,
    currency: 'EUR',
    detailsStatus: 'unavailable',
    lines: []
  }
  render(
    <PegolottiOrdersView
      initialSupplier="metro"
      initialScreenFilters={{ query: 'BC', to: '2026-10-31', source: 'invoice' }}
      orders={[
        base,
        { ...base, id: 'future', reference: 'BC 42', orderedOn: '2026-11-01' },
        { ...base, id: 'portal', reference: 'BC 43', source: 'portal' },
        { ...base, id: 'unmatched', reference: 'DD 11' }
      ]}
      supplierNames={new Map([['metro', 'METRO']])}
      openingInvoice={null}
      orderInvoiceError={null}
      onOpenInvoice={vi.fn()}
    />
  )
  expect(screen.getByRole('tab', { name: /BC 41/ })).toBeTruthy()
  expect(screen.queryByRole('tab', { name: /BC 42|BC 43|DD 11/ })).toBeNull()
})

it('opens the attested PDF from a portal order in the local Commandes chat', () => {
  const result = readPegolottiSupplierChatResult({
    kind: 'orders',
    supplierId: 'halal-food-service',
    supplierName: 'Halal Food Service',
    profileId: 'restaurant-a',
    total: 2,
    orders: [
      {
        id: 'order-linked',
        reference: 'BC-51',
        source: 'portal',
        orderedOn: null,
        totalCents: 1500,
        linkedInvoices: [{ id: 'pdf-confirmed', number: 'FAC-51' }]
      },
      { id: 'order-other', reference: 'BC-52', source: 'portal', orderedOn: null, totalCents: null }
    ]
  })
  if (result?.kind !== 'orders') {
    throw new Error('Résultat structuré Commandes invalide.')
  }
  const pending = Promise.withResolvers<string>()
  const readInvoicePdf = vi.fn(() => pending.promise)
  const state = useAppStore.getState()
  const renderCard = (profileId: string) => {
    useAppStore.setState({ activeOrcaProfileId: profileId, orcaProfileSwitching: false })
    return render(
      <NativeChatVisualOwnerContext.Provider value={ordersChatOwner}>
        <NativeChatPegolottiOrdersCard result={result} api={{ readInvoicePdf }} />
      </NativeChatVisualOwnerContext.Provider>
    )
  }
  try {
    const original = renderCard('restaurant-a')
    fireEvent.click(
      screen.getByRole('button', { name: 'Ouvrir le PDF FAC-51 de la commande BC-51' })
    )
    expect(readInvoicePdf).toHaveBeenCalledExactlyOnceWith('pdf-confirmed', {
      profileId: 'restaurant-a',
      supplierId: 'halal-food-service',
      invoiceId: 'pdf-confirmed',
      sourceHash: undefined
    })
    expect(screen.queryByRole('button', { name: /PDF.*BC-52/ })).toBeNull()
    original.unmount()
    renderCard('restaurant-b')
    expect(screen.queryByRole('button', { name: /PDF.*BC-51/ })).toBeNull()
  } finally {
    cleanup()
    useAppStore.setState({
      activeOrcaProfileId: state.activeOrcaProfileId,
      orcaProfileSwitching: state.orcaProfileSwitching
    })
  }
})
