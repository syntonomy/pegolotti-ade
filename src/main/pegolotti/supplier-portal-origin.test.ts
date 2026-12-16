import { expect, it } from 'vitest'
import { mayNavigateSupplierPortal } from './supplier-portal-origin'

it('treats every default-port https origin of the supplier domain as its portal', () => {
  const policy = { origin: 'https://www.example.fr' }
  expect(mayNavigateSupplierPortal(policy, 'https://shop.example.fr/x')).toBe(true)
  expect(mayNavigateSupplierPortal(policy, 'http://shop.example.fr/x')).toBe(false)
  expect(mayNavigateSupplierPortal(policy, 'https://shop.example.fr:8443/x')).toBe(false)
  expect(mayNavigateSupplierPortal(policy, 'https://user:secret@shop.example.fr/x')).toBe(false)
  expect(mayNavigateSupplierPortal(policy, 'https://shop.example.com/x')).toBe(false)
})
