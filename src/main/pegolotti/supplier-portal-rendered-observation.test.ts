import type { WebContents } from 'electron'
import { expect, it, vi } from 'vitest'
import { supplierObservationReadUrl } from './supplier-portal-observation-data'
import { SupplierPortalRenderedObserver } from './supplier-portal-rendered-observation'

vi.mock('./supplier-portal-network-observation', () => ({
  observeSupplierPortalNetwork: async () => ({
    close() {},
    settle: async () => ({
      responses: [],
      addresses: new Map(),
      truncated: false,
      unavailableResponses: false,
      nonReadRequestsBlocked: false
    })
  })
}))
vi.mock('./supplier-portal-rendered-document', () => ({
  readSupplierRenderedDocument: async () => ({
    challenge: false,
    title: 'Catalogue',
    text: 'Riz 21,00 €',
    structure: [],
    links: [],
    searches: [],
    truncated: false
  })
}))

it('renders an observed read category named Commander while refusing unknown and write destinations', async () => {
  const lifetime = new AbortController()
  const observed = new Set(['https://supplier.example.com/10-commander'])
  const permitted = new Set(['https://supplier.example.com/10-commander'])
  const observer = new SupplierPortalRenderedObserver(
    'profile',
    lifetime.signal,
    (value) => observed.has(value),
    async (url, _signal, beforeOpen) => {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this fixture supplies the page URL consumed by the observer; document/network readers are replaced above.
      const contents = { getURL: () => url, on: () => {}, off: () => {} } as unknown as WebContents
      const close = await beforeOpen(contents)
      return { contents, close }
    },
    supplierObservationReadUrl(
      (value) => (permitted.has(value) ? new URL(value) : null),
      (url) => observed.has(url.href)
    )
  )
  const context = {
    profileId: 'profile',
    scope: 'task-category',
    signal: lifetime.signal,
    isCurrent: () => true
  }
  await expect(
    observer.observe({ kind: 'open', url: 'https://supplier.example.com/10-commander' }, context)
  ).resolves.toMatchObject({
    status: 'observed',
    url: 'https://supplier.example.com/10-commander',
    text: 'Riz 21,00 €'
  })
  for (const path of ['/11-commander', '/cart/add', '/cart/checkout', '/catalogue']) {
    await expect(
      observer.observe({ kind: 'open', url: `https://supplier.example.com${path}` }, context)
    ).rejects.toThrow('supplier_observation_address_refused')
  }
  permitted.clear()
  await expect(
    observer.observe({ kind: 'open', url: 'https://supplier.example.com/10-commander' }, context)
  ).rejects.toThrow('supplier_observation_address_refused')
})
