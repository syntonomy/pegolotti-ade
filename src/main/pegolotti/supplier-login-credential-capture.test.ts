import { expect, it } from 'vitest'
import { createSupplierLoginCredentialCapture } from './supplier-login-credential-capture'

const form = {
  documentUrl: 'https://shop.example/login?next=/cart',
  actionUrl: 'https://shop.example/login',
  enctype: 'application/x-www-form-urlencoded',
  identifierName: 'email',
  passwordName: 'password'
}

function signInPost(body: string, overrides: Record<string, unknown> = {}) {
  return {
    method: 'POST',
    resourceType: 'mainFrame' as const,
    url: 'https://shop.example/login',
    uploadData: [{ bytes: Buffer.from(body) }],
    ...overrides
  }
}

function capture(now = () => 0) {
  const result = createSupplierLoginCredentialCapture({
    mayNavigate: (url) => new URL(url).origin === 'https://shop.example',
    now
  })
  result.setForm(form)
  return result
}

it('keeps only the probed fields of a sign-in posted to the official form, once', () => {
  const login = capture()
  login.inspect(signInPost('email=chef%40resto.test&password=p%C3%A2ss+word&back=x'))

  expect(login.take()).toEqual({ identifier: 'chef@resto.test', password: 'pâss word' })
  expect(login.take()).toBeNull()
})

it('keeps the last of two sign-ins', () => {
  const login = capture()
  login.inspect(signInPost('email=chef%40resto.test&password=wrong'))
  login.inspect(signInPost('email=chef%40resto.test&password=right'))

  expect(login.take()).toEqual({ identifier: 'chef@resto.test', password: 'right' })
})

it.each([
  ['another origin', signInPost('email=a&password=b', { url: 'https://evil.example/login' })],
  ['another path', signInPost('email=a&password=b', { url: 'https://shop.example/newsletter' })],
  ['plain http', signInPost('email=a&password=b', { url: 'http://shop.example/login' })],
  ['a GET', signInPost('email=a&password=b', { method: 'GET' })],
  ['a script request', signInPost('email=a&password=b', { resourceType: 'xhr' })],
  ['a frame', signInPost('email=a&password=b', { resourceType: 'subFrame' })],
  ['no password', signInPost('email=a&pass=b')],
  ['two identifiers', signInPost('email=a&email=c&password=b')],
  ['a file part', signInPost('email=a&password=b', { uploadData: [{ file: '/tmp/x' }] })],
  ['a legacy charset', signInPost('email=a&password=p%E2ss')]
])('ignores %s', (_case, request) => {
  const login = capture()
  login.inspect(request)

  expect(login.take()).toBeNull()
})

it('ignores a multipart form', () => {
  const login = capture()
  login.setForm({ ...form, enctype: 'multipart/form-data' })
  login.inspect(signInPost('email=a&password=b'))

  expect(login.take()).toBeNull()
})

it('drops a sign-in that was not verified within ten minutes', () => {
  let now = 0
  const login = capture(() => now)
  login.inspect(signInPost('email=a&password=b'))
  now = 11 * 60_000

  expect(login.take()).toBeNull()
})

it('drops a sign-in once the portal shows its login form again', () => {
  const login = capture()
  const probedBefore = login.revision()
  login.inspect(signInPost('email=a&password=wrong'))
  login.setForm(form, probedBefore)
  expect(login.take()).toEqual({ identifier: 'a', password: 'wrong' })

  login.inspect(signInPost('email=a&password=wrong'))
  login.setForm(form, login.revision())

  expect(login.take()).toBeNull()
})

it('drops a sign-in that no verification claims shortly after the owner window closes', () => {
  let now = 0
  const login = capture(() => now)
  login.inspect(signInPost('email=a&password=b'))
  login.ownerWindowClosed()
  now = 3 * 60_000

  expect(login.take()).toBeNull()
})
