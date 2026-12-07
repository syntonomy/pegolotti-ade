import { expect, it } from 'vitest'
import { allowsSupplierRenderedReadResource } from './supplier-rendered-read-resource'

it('keeps rendered requests inside declared GET reads and separate static assets', () => {
  const policy = {
    origin: 'https://supplier.example.com',
    resourceOrigins: ['https://static.example.com'],
    readUrl(value: string) {
      const url = new URL(value)
      return url.origin === 'https://supplier.example.com' &&
        ((url.pathname === '/panier' && url.search === '?action=show') ||
          (url.pathname === '/api/products' && url.search === '?page=2'))
        ? url
        : null
    }
  }
  const permits = (path: string, type: string) =>
    allowsSupplierRenderedReadResource(policy, new URL(path, policy.origin), type)
  expect(permits('/panier?action=show', 'xhr')).toBe(true)
  expect(permits('/api/products?page=2', 'xhr')).toBe(true)
  expect(permits('/panier?add=1&id_product=20', 'xhr')).toBe(false)
  expect(permits('/panier?delete=1&id_product=20', 'image')).toBe(false)
  expect(permits('/api/orders?confirm=1', 'xhr')).toBe(false)
  expect(permits('/api/unobserved', 'xhr')).toBe(false)
  expect(permits('/assets/theme.js?v=3', 'script')).toBe(true)
  expect(permits('/assets/theme.js?add=1', 'script')).toBe(false)
  expect(permits('/api/cart.js', 'xhr')).toBe(false)
  expect(permits('https://static.example.com/theme.css?v=3', 'stylesheet')).toBe(true)
  expect(permits('https://outside.example.com/theme.css?v=3', 'stylesheet')).toBe(false)
  expect(permits('/panier?action=show', 'webSocket')).toBe(false)
})
