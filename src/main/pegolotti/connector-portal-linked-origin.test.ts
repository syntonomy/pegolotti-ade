import { afterEach, expect, it, vi } from 'vitest'
import { admitConnectorLinkedOrigin } from './connector-portal-linked-origin'
import {
  ConnectorPortalAgentActionError,
  observeConnectorPortalPage
} from './connector-portal-observation'
import { describeConnectorSiblingSites } from './connector-portal-origin-scope'
import { prepareConnectorPortal, release } from './connector-portal-registry'
import { parseHtml } from './supplier-html'
import { SupplierPortalSession, type SupplierPortalPolicy } from './supplier-portal-session'

vi.mock('electron', () => ({}))
vi.mock('./supplier-portal-linked-handoff', () => ({ runSupplierLinkedHandoff: vi.fn() }))
vi.mock('./supplier-portal-session', async () => ({
  sameSupplierOrigin: (await import('./supplier-portal-origin')).sameSupplierOrigin,
  SupplierPortalSession: vi.fn()
}))

const origin = 'https://www.example.fr'
const home = `<title>Mon compte</title><main>
  <a href="https://shop.example.fr/shop">Boutique</a>
  <a href="https://portail.example.fr/oauth2/authorize">Identité</a>
  <a href="https://portail.example.fr/profil">Profil</a>
  <a href="https://shop.example.com/shop">Autre site</a></main>`
let policy: SupplierPortalPolicy | undefined
const entries: NonNullable<ReturnType<typeof prepareConnectorPortal>>[] = []

afterEach(() => entries.splice(0).forEach(release))

async function portal(taskId: string, verified: boolean) {
  vi.mocked(SupplierPortalSession).mockImplementation(function (_profile, captured) {
    policy = captured
    const response = new Response(home, { headers: { 'Content-Type': 'text/html' } })
    Object.defineProperty(response, 'url', { value: `${origin}/` })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: admission only reads pages and closes the session.
    return { read: async () => response, close: () => {} } as unknown as SupplierPortalSession
  })
  const entry = prepareConnectorPortal({
    profileId: 'profile',
    taskId,
    name: 'Fournisseur',
    origin,
    portal: `${origin}/`,
    isCurrent: () => true,
    onConnected: () => {}
  })!
  entries.push(entry)
  entry.state = verified ? 'connected' : 'awaiting-login'
  await observeConnectorPortalPage(entry, origin, '/', () => true)
  return entry
}

it('attaches an observed same-site shop to the verified session without changing its origin', async () => {
  const entry = await portal('task_linked_shop', true)
  expect(policy!.readUrl('https://shop.example.fr/shop')).toBeNull()

  expect(admitConnectorLinkedOrigin(entry, { address: 'https://shop.example.fr/shop' })).toEqual({
    origin: 'https://shop.example.fr',
    url: 'https://shop.example.fr/shop'
  })
  expect(entry.origin).toBe(origin)
  expect(policy!.readUrl('https://shop.example.fr/shop')?.href).toBe('https://shop.example.fr/shop')
  expect(policy!.readUrl('https://shop.example.fr/other')).toBeNull()
  expect(
    admitConnectorLinkedOrigin(entry, { address: 'https://shop.example.fr/panier/vider' }).url
  ).toBe('https://shop.example.fr/shop')
})

it('refuses unobserved hosts, linked identity services, other sites and unverified sessions', async () => {
  const entry = await portal('task_linked_refused', true)
  for (const address of [
    'https://livraison.example.fr/shop',
    'https://portail.example.fr/profil',
    'https://shop.example.com/shop'
  ]) {
    expect(() => admitConnectorLinkedOrigin(entry, { address })).toThrow(
      ConnectorPortalAgentActionError
    )
  }
  const pending = await portal('task_linked_unverified', false)
  // A page read before verification names no shop, even once the session is verified later.
  pending.state = 'connected'
  expect(() =>
    admitConnectorLinkedOrigin(pending, { address: 'https://shop.example.fr/shop' })
  ).toThrow(ConnectorPortalAgentActionError)
  expect(policy!.readUrl('https://shop.example.fr/shop')).toBeNull()
})

it('describes a linked shop beside mail, phone and doubled-slash links', () => {
  const page = parseHtml(`<a href="mailto:contact@example.fr">Écrire</a>
    <a href="tel:+33100000000">Appeler</a><a href="https://www.example.fr//">Accueil</a>
    <a href="https://shop.example.fr/shop?ref=1">Boutique</a>`)
  const { sites } = describeConnectorSiblingSites(page, new URL(`${origin}/compte`))
  expect(sites.map(({ url, label }) => [url, label])).toEqual([
    ['https://shop.example.fr/shop', 'Boutique']
  ])
})
