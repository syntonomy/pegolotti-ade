import type { Cookie } from 'electron'
import { expect, it, vi } from 'vitest'
import { supplierPreviewCookie } from './supplier-preview-browser-state'

vi.mock('electron', () => ({}))

it('copies supplier authentication cookies with their original browser scope', () => {
  const origins = ['https://shop.metro.fr', 'https://idam.metro.fr']
  const cookie: Cookie = {
    domain: '.metro.fr',
    path: '/authorize',
    name: 'session',
    value: 'example',
    hostOnly: false,
    secure: true,
    httpOnly: true,
    session: true,
    sameSite: 'lax'
  }
  expect(supplierPreviewCookie(cookie, origins)).toEqual({
    url: 'https://metro.fr/authorize',
    domain: '.metro.fr',
    path: '/authorize',
    name: 'session',
    value: 'example',
    secure: true,
    httpOnly: true,
    sameSite: 'lax'
  })
  expect(
    supplierPreviewCookie({ ...cookie, domain: 'idam.metro.fr', hostOnly: true }, origins)
  ).not.toHaveProperty('domain')
  expect(
    supplierPreviewCookie({ ...cookie, domain: 'docs.metro.fr', hostOnly: true }, origins)
  ).toBeNull()
  expect(supplierPreviewCookie({ ...cookie, domain: 'other.test' }, origins)).toBeNull()
})
