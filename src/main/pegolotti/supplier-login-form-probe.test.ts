import { runInNewContext } from 'node:vm'
import { afterEach, expect, it } from 'vitest'
import { readSupplierLoginFormProbe, supplierLoginFormProbe } from './supplier-login-form-probe'

const pages: (() => Promise<void>)[] = []

afterEach(async () => {
  await Promise.all(pages.splice(0).map((close) => close()))
})

async function probe(body: string) {
  const { Window } = await import('happy-dom')
  const window = new Window({ url: 'https://portail.example/connexion' })
  pages.push(() => window.happyDOM.abort())
  window.document.body.innerHTML = body
  return readSupplierLoginFormProbe(
    runInNewContext(supplierLoginFormProbe, {
      document: window.document,
      location: window.location,
      getComputedStyle: window.getComputedStyle.bind(window),
      URL
    })
  )
}

const simpleForm = (extra = '') => `
  <form method="post" action="/web/login">
    <input type="hidden" name="csrf_token" value="token">
    <input type="email" name="login" required>
    <input type="password" name="password" required>
    <input type="checkbox" name="remember" required>
    ${extra}
    <button type="submit">Se connecter</button>
  </form>`

it('accepts a single email and password form posting to the portal', async () => {
  expect(await probe(simpleForm())).toEqual({
    state: 'simple',
    actionOrigin: 'https://portail.example',
    password: true
  })
})

it('refuses a login form protected by a captcha', async () => {
  expect((await probe(simpleForm('<div class="g-recaptcha"></div>'))).state).toBe('captcha')
})

it('refuses a one-time code step', async () => {
  expect(
    (await probe('<form method="post"><input autocomplete="one-time-code" name="code"></form>'))
      .state
  ).toBe('second_factor')
})

it('refuses a form with another required visible text field', async () => {
  expect((await probe(simpleForm('<input type="text" name="company" required>'))).state).toBe(
    'unknown_form'
  )
})
