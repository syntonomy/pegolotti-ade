import { afterEach, expect, it, vi } from 'vitest'
import { readSupplierCatalogueImage } from './supplier-catalogue-image'

afterEach(() => vi.unstubAllGlobals())

const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWZsAAAAASUVORK5CYII='

it('serves a documented supplier thumbnail without credentials and refuses foreign redirects', async () => {
  const origin = 'https://grossiste.example.com'
  const trusted = `${origin}/web/image/product.product/41/image_128`
  const redirect = `${origin}/web/image/product.product/42/image_128`
  const request = vi.fn(async (url: string) =>
    url === trusted
      ? new Response(Buffer.from(png, 'base64'), { headers: { 'content-type': 'image/png' } })
      : new Response(null, { status: 302, headers: { location: 'https://other.test/asset.png' } })
  )
  vi.stubGlobal('fetch', request)
  const product = {
    supplierId: 'connector-0123456789abcdef',
    name: 'Farine',
    id: '41',
    observedAt: '2026-11-20'
  } as const

  expect(await readSupplierCatalogueImage({ ...product, imageUrl: trusted }, origin)).toBe(
    `data:image/png;base64,${png}`
  )
  expect(await readSupplierCatalogueImage({ ...product, imageUrl: redirect }, origin)).toBeNull()
  expect(
    await readSupplierCatalogueImage(
      { ...product, imageUrl: 'https://other.test/asset.png' },
      origin
    )
  ).toBeNull()
  expect(request.mock.calls.map(([url]) => url)).toEqual([trusted, redirect])
  expect(request).toHaveBeenCalledWith(trusted, expect.objectContaining({ credentials: 'omit' }))
})

it('uses the activated connector origin to serve its public product image', async () => {
  const product = {
    supplierId: 'connector-0123456789abcdef',
    name: 'Farine',
    id: '41',
    observedAt: '2026-11-20',
    imageUrl: 'https://grossiste.example.com/produits/farine.png'
  } as const
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(Buffer.from(png, 'base64'), { headers: { 'content-type': 'image/png' } })
    )
  )

  await expect(readSupplierCatalogueImage(product, 'https://autre.example.com')).resolves.toBeNull()
  await expect(readSupplierCatalogueImage(product, 'https://grossiste.example.com')).resolves.toBe(
    `data:image/png;base64,${png}`
  )
})
