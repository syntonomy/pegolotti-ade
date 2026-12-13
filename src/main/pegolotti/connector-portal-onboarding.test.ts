import { EventEmitter } from 'node:events'
import { runInNewContext } from 'node:vm'
import { net, type BrowserWindow, type ClientRequest, type Session } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'
import { verifyEasyCmdActivation } from './connector-easycmd-activation'
import {
  getConnectorPortalDiscovery,
  expireConnectorPortalSession,
  hasConnectedConnectorPortal,
  openConnectorPortal,
  inspectConnectorPublicPortal,
  observeConnectorRenderedPortal,
  prepareConnectorPortal,
  readConnectorDocumentDiagnosisPortal,
  readConnectorPortalEvidence,
  readConnectorPortalStatus,
  releaseConnectorPortalsForProfile
} from './connector-portal-onboarding'
import {
  ConnectorPortalAgentActionError,
  ConnectorPortalObservationRedirectError
} from './connector-portal-observation'
import { readPreparedConnectorPortalState } from './connector-portal-registry'
import { requestSupplierPortal } from './supplier-portal-http-request'
import { SupplierPortalSession } from './supplier-portal-session'
import { connectorObservedDocumentIssues } from './connector-observed-documents'
import { connectorDocumentCapabilityFixtures } from './connector-observed-documents.test-fixture'

vi.mock('electron', () => ({ net: { request: vi.fn() } }))
vi.mock('./supplier-portal-session', () => ({
  sameSupplierOrigin: vi.fn((value: string, origin: string) => {
    const target = URL.parse(value, origin)
    return target?.origin === origin && !target.username && !target.password ? target : null
  }),
  SupplierPortalSession: vi.fn()
}))
vi.mock('./connector-public-portal-discovery', async () => {
  const { resolveSupplierCommercialDestination } =
    await import('./supplier-login-commercial-destination')
  return {
    probePublicSupplierDestination: () => {
      throw new Error('Public probe not used by this fixture')
    },
    discoverPublicSupplierPortal: (input: {
      initialUrl: string
      signal?: AbortSignal
      isCurrent: () => boolean
    }) =>
      resolveSupplierCommercialDestination({
        ...input,
        readPage: async (url) => ({
          url,
          html: '<a href="https://delivery.example.com/">Boutique livraison</a><a href="https://orders.example.com/shop">Boutique professionnelle</a>'
        })
      })
  }
})

const origin = 'https://supplier.example.com'
const challenge = `<form><input type="password" name="password" value="private-password"></form>
  <footer><p>www.catalogue-identification.fr</p></footer>`
const dashboard = `<title>Catalogue Fournisseur</title><h1>Catalogue</h1>
  <a href="/Orders">Commandes</a><a href="/Cart/RemoveItem">Retirer</a>
  <a href="/Home/SelectClient">Nouvelle commande</a>
  <a href="/Orders/Workflow" data-method="post">Vérifier</a>
  <a href="/Orders?access_token=private">Avec jeton</a>
  <a href="https://other.example/Orders">Externe</a>
  <a href="/Account/Logout">Déconnexion</a>
  <footer><a href="https://catalogue-fournisseur.fr/produits?token=private-value">Site public</a>
    <p>www.catalogue-alternatif.fr</p><p>Contact faut-masquer@contact-fournisseur.fr</p>
    <div hidden><a href="https://catalogue-masque.fr">Lien masqué</a></div></footer>
  <form action="/Products/Search" method="get"><input name="query" value="private-input-value">
    <input type="hidden" name="token" value="private-form-token">
    <button id="searchProducts">Chercher les produits</button>
    <button hidden>Action masquée</button></form>
  <button type="button" aria-label="Ajouter un produit" data-action="private-button-data"></button>
  <script src="/scripts/catalogue.js?v=3"></script>
  <script src="https://other.example/catalogue.js"></script>
  <script>const token = "embedded-secret";</script>`

function portalDocument(url: string, html: string): Response {
  const response = new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
  Object.defineProperty(response, 'url', { value: url })
  return response
}

function mockPortal(initial: Response) {
  const contents = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    isLoadingMainFrame: () => false,
    isLoading: () => false,
    getURL: vi.fn(() => `${origin}/Account/Login`),
    executeJavaScriptInIsolatedWorld: vi.fn(
      async (_world: number, _scripts: Electron.WebSource[]) => ({
        challenge: true,
        signOut: false
      })
    )
  })
  let readUrl: (value: string) => URL | null = () => null
  let closed = false
  const window = Object.assign(new EventEmitter(), {
    webContents: contents,
    isDestroyed: () => closed,
    isVisible: () => !closed,
    close: () => {
      if (!closed) {
        closed = true
        window.emit('closed')
      }
    }
  })
  const read = vi.fn<(url: string) => Promise<Response>>()
  const postReadForm = vi.fn<(url: string, form: URLSearchParams) => Promise<Response>>()
  read.mockResolvedValueOnce(initial)
  vi.mocked(SupplierPortalSession).mockImplementation(function (_id, policy) {
    readUrl = policy.readUrl
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this fixture implements the session read, login and close ports used by onboarding.
    return {
      read,
      postReadForm,
      observeRenderedPage: async (target: { kind: string; url?: string }) => ({
        url: target.url,
        links: []
      }),
      confirmLoginDestination: async () => {},
      takeCapturedSignIn: () => null,
      async openLogin(_onReturn: () => void, observe?: (attached: BrowserWindow) => void) {
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the observer reads only the fixture's webContents and implemented window lifecycle.
        observe?.(window as unknown as BrowserWindow)
        contents.emit('did-finish-load')
      },
      close: window.close
    } as unknown as SupplierPortalSession
  })
  return { contents, read, postReadForm, readUrl: (value: string) => readUrl(value) }
}

function request(taskId: string, onConnected = vi.fn()) {
  return {
    profileId: 'profile',
    taskId,
    name: 'Supplier',
    origin,
    portal: `${origin}/`,
    isCurrent: () => true,
    onConnected
  }
}

afterEach(() => releaseConnectorPortalsForProfile('profile'))

function mockSelectablePortal(challengeVisible: boolean): void {
  vi.mocked(SupplierPortalSession).mockImplementation(function (_id, policy) {
    let closed = false
    const contents = Object.assign(new EventEmitter(), {
      isDestroyed: () => closed,
      isLoadingMainFrame: () => false,
      isLoading: () => false,
      getURL: () => policy.loginUrl,
      executeJavaScriptInIsolatedWorld: async () => ({
        challenge: challengeVisible,
        signOut: false
      })
    })
    const window = Object.assign(new EventEmitter(), {
      webContents: contents,
      isDestroyed: () => closed,
      isVisible: () => !closed,
      close() {
        closed = true
        window.emit('closed')
      }
    })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this fixture implements the public onboarding session and window ports only.
    return {
      read: async (url: string) => portalDocument(url, '<title>Page publique</title>'),
      confirmLoginDestination: async () => {},
      openLogin: async (_returned: () => void, observe?: (attached: BrowserWindow) => void) => {
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: onboarding uses only this fixture window's implemented lifecycle and web contents.
        observe?.(window as unknown as BrowserWindow)
        contents.emit('did-finish-load')
      },
      close: window.close
    } as unknown as SupplierPortalSession
  })
}

it('reselects an observed destination after a public opening without losing the original site references', async () => {
  mockSelectablePortal(false)
  const input = { ...request('task_reselect_public'), onDestinationSelected: () => {} }
  prepareConnectorPortal(input)
  expect(readConnectorPortalStatus(input.profileId, input.taskId)).toBe('ready')
  const inspect = (action: { siteRef?: string; select?: boolean }) =>
    inspectConnectorPublicPortal(
      input.profileId,
      input.taskId,
      action,
      new AbortController().signal,
      input.isCurrent
    )
  const observed = await inspect({})
  if (!('candidates' in observed)) {
    throw new Error('Public discovery must return candidates')
  }
  const delivery = observed.candidates.find((site) => site.url === 'https://delivery.example.com/')!
  const shop = observed.candidates.find((site) => site.url === 'https://orders.example.com/shop')!
  await inspect({ siteRef: delivery.siteRef, select: true })
  await openConnectorPortal({
    ...input,
    origin: 'https://delivery.example.com',
    portal: 'https://delivery.example.com/'
  })
  await vi.waitFor(() =>
    expect(readConnectorPortalStatus(input.profileId, input.taskId)).toBe('awaiting-login')
  )
  await inspect({ siteRef: shop.siteRef, select: true })
  expect(readPreparedConnectorPortalState(input.profileId, input.taskId)).toMatchObject({
    origin: 'https://orders.example.com',
    entryPath: '/shop'
  })
})

it('protects the current login destination once a challenge is displayed', async () => {
  mockSelectablePortal(true)
  const input = { ...request('task_reselect_challenge'), onDestinationSelected: () => {} }
  prepareConnectorPortal(input)
  const inspect = (action: { siteRef?: string; select?: boolean }) =>
    inspectConnectorPublicPortal(
      input.profileId,
      input.taskId,
      action,
      new AbortController().signal,
      input.isCurrent
    )
  const observed = await inspect({})
  if (!('candidates' in observed)) {
    throw new Error('Public discovery must return candidates')
  }
  const delivery = observed.candidates.find((site) => site.url === 'https://delivery.example.com/')!
  const shop = observed.candidates.find((site) => site.url === 'https://orders.example.com/shop')!
  await inspect({ siteRef: delivery.siteRef, select: true })
  await openConnectorPortal({
    ...input,
    origin: 'https://delivery.example.com',
    portal: 'https://delivery.example.com/'
  })
  await vi.waitFor(() =>
    expect(readConnectorPortalStatus(input.profileId, input.taskId)).toBe('awaiting-login')
  )
  await expect(inspect({ siteRef: shop.siteRef, select: true })).rejects.toBeInstanceOf(
    ConnectorPortalAgentActionError
  )
  expect(readPreparedConnectorPortalState(input.profileId, input.taskId)).toMatchObject({
    origin: 'https://delivery.example.com',
    entryPath: '/'
  })
})

it('follows observed PrestaShop catalogue pages and proves protected documents without publishing customer identifiers', async () => {
  const marker =
    '<script>var prestashop = {"customer":{"is_logged":true,"email":"private@example.test"},"static_token":"private-token","urls":{"pages":{"cart":"https://supplier.example.com/panier"}}};</script>'
  const home = `<body id="index">${marker}
    <a href="/compte">Mon compte</a><a href="/panier?action=show">Panier</a>
    <ul id="top-menu"><li><a href="/10-commander">Commander</a></li>
      <li><a href="/12-supprimer">Supprimer</a></li>
      <li><a href="/13-catalogue" data-method="POST">Catalogue</a></li></ul></body>`
  const { contents, read } = mockPortal(portalDocument(`${origin}/`, home))
  contents.getURL.mockReturnValue(`${origin}/`)
  contents.executeJavaScriptInIsolatedWorld.mockResolvedValue({ challenge: false, signOut: true })
  const references = Array.from(
    { length: 95 },
    (_, i) => `<a href="/reference-${i}">Référence ${i}</a>`
  ).join('')
  read.mockImplementation(async (url) => {
    switch (new URL(url).pathname + new URL(url).search) {
      case '/10-commander':
        return portalDocument(
          url,
          `<body id="category">${marker}${references}
          <a rel="next" href="?page=2">Suivante</a>
          <a href="?page=3&token=private-token">Autre page</a></body>`
        )
      case '/10-commander?page=2':
        return portalDocument(url, `<body id="category">${marker}</body>`)
      case '/compte':
        return portalDocument(
          url,
          `<body id="my-account">${marker}<a href="/mes-commandes">Commandes</a></body>`
        )
      case '/mes-commandes':
        return portalDocument(
          url,
          `<body id="history">${marker}<main id="content"><table>
          <thead><tr><th>Référence de commande</th><th>Date</th><th>Prix total</th><th>État</th></tr></thead>
          <tbody><tr><td>BC331</td><td>25/10/2026</td><td>24,90 €</td><td>Livrée</td><td>
          <a href="/index.php?controller=order-detail&amp;id_order=331">Détails</a>
          </td></tr>
          ${Array.from({ length: 92 }, (_, index) => 332 + index)
            .map(
              (id) => `<tr>
            <td>BC${id}</td><td>24/10/2026</td><td>19,90 €</td><td>Livrée</td><td>
            <a href="/index.php?controller=order-detail&amp;id_order=${id}">Détails</a>
            ${id === 334 ? '<a href="/index.php?controller=pdf-invoice&amp;id_order=334">Facture</a>' : ''}
            </td></tr>`
            )
            .join('')}
          </tbody></table></main></body>`
        )
      case '/index.php?controller=order-detail&id_order=331':
        return portalDocument(
          url,
          `<body id="order-detail">${marker}<main id="content">
          <table id="order-products"><thead><tr><th>Produit</th><th>Quantité</th><th>Prix unitaire</th><th>Prix total</th></tr></thead>
          <tbody><tr><td>Farine</td><td>2</td><td>12,45 €</td><td>24,90 €</td></tr></tbody></table></main></body>`
        )
      case '/index.php?controller=pdf-invoice&id_order=334': {
        const response = new Response('%PDF-1.5\n', {
          headers: { 'content-type': 'application/pdf' }
        })
        Object.defineProperty(response, 'url', { value: url })
        return response
      }
      default:
        throw new Error('Lecture inattendue.')
    }
  })
  const input = request('task_prestashop')
  await openConnectorPortal(input)
  await vi.waitFor(() =>
    expect(hasConnectedConnectorPortal(input.profileId, input.origin)).toBe(true)
  )
  const discovery = getConnectorPortalDiscovery('profile', input.taskId)!
  const proof = await discovery.verifyPrestaShopDocuments('/compte', '/mes-commandes', () => true)
  expect(proof).toMatchObject({
    accountPath: '/compte',
    historyPath: '/mes-commandes',
    orderCount: 93,
    details: 'verified',
    invoices: 'verified',
    pagination: false,
    incomplete: false
  })
  const { full, catalogueOnly } = connectorDocumentCapabilityFixtures(origin)
  const requirements = discovery.readDocumentRequirements()
  expect(
    connectorObservedDocumentIssues(catalogueOnly, requirements).map(({ path }) => path)
  ).toEqual([['prestashopDocuments'], ['invoiceImport']])
  expect(connectorObservedDocumentIssues(full, requirements)).toEqual([])
  expect(
    connectorObservedDocumentIssues(
      { ...full, invoiceImport: { mode: 'manual', reason: 'PDF ignorés.' } },
      requirements
    ).map(({ path }) => path)
  ).toEqual([['invoiceImport']])
  expect(getConnectorPortalDiscovery('other-profile', input.taskId)).toBeUndefined()
  await expect(
    discovery.verifyPrestaShopDocuments('/compte', '/historique-non-observe', () => true)
  ).rejects.toThrow()
  const observed = await discovery.readEvidence(undefined, () => true)
  expect(observed.catalogueProtocol).toBe('prestashop')
  expect(observed.links.map(({ path }) => path)).toEqual([
    '/compte',
    '/panier?action=show',
    '/10-commander'
  ])
  expect(JSON.stringify(observed)).not.toMatch(/private|331/)
  for (const target of ['/10-commander', '/panier?action=show']) {
    await expect(
      observeConnectorRenderedPortal(
        input.profileId,
        input.taskId,
        'native-category',
        { kind: 'open', url: `${origin}${target}` },
        new AbortController().signal,
        () => true
      )
    ).resolves.toMatchObject({ url: `${origin}${target}` })
  }
  for (const path of [
    '/11-commander',
    '/12-supprimer',
    '/13-catalogue',
    '/cart/checkout',
    '/panier?action=add',
    '/panier?action=show&token=private-token'
  ]) {
    await expect(
      observeConnectorRenderedPortal(
        input.profileId,
        input.taskId,
        'native-category',
        { kind: 'open', url: `${origin}${path}` },
        new AbortController().signal,
        () => true
      )
    ).rejects.toBeInstanceOf(ConnectorPortalAgentActionError)
  }
  await expect(discovery.readEvidence('/10-commander?page=2', () => true)).rejects.toThrow()
  const category = await discovery.readEvidence('/10-commander', () => true)
  expect(category.links.map(({ path }) => path)).toContain('/10-commander?page=2')
  expect(category.links.map(({ path }) => path)).toContain('/reference-0')
  expect(category.links).toHaveLength(90)
  await expect(discovery.readEvidence('/10-commander?page=2', () => true)).resolves.toMatchObject({
    path: '/10-commander?page=2'
  })
  await expect(
    discovery.readEvidence('/10-commander?page=3&token=private-token', () => true)
  ).rejects.toThrow()
  expireConnectorPortalSession(input.profileId, input.taskId, input.origin)
  expect(getConnectorPortalDiscovery(input.profileId, input.taskId)).toBeUndefined()
  expect(discovery.readDocumentRequirements()).toBeUndefined()
})

it('keeps the login window open when the home only carries a hidden sign-out link', async () => {
  const href = '/?mylogout=1'
  const { contents, read } = mockPortal(
    portalDocument(`${origin}/`, `<a href="${href}">Sortir</a>`)
  )
  contents.getURL.mockReturnValue(`${origin}/`)
  contents.executeJavaScriptInIsolatedWorld.mockImplementation(
    async (_world: number, scripts: Electron.WebSource[]) =>
      runInNewContext(scripts[0]?.code ?? '', {
        URL,
        window: { location: new URL(origin) },
        document: {
          querySelector: () => null,
          querySelectorAll: () => [
            { tagName: 'A', getAttribute: () => href, checkVisibility: () => false }
          ]
        }
      })
  )
  const input = request('task_hidden_signout')
  await openConnectorPortal(input)
  await vi.waitFor(() =>
    expect(readConnectorPortalStatus('profile', input.taskId)).toBe('awaiting-login')
  )
  contents.emit('did-finish-load')
  await vi.waitFor(() => expect(contents.executeJavaScriptInIsolatedWorld).toHaveBeenCalledTimes(2))
  expect(read).not.toHaveBeenCalled()
  expect(hasConnectedConnectorPortal(input.profileId, input.origin)).toBe(false)
})

it('reopens an expired task session and resumes after its next login', async () => {
  const first = mockPortal(portalDocument(`${origin}/Account/Login`, challenge))
  let resumedState: string | undefined
  const input = {
    ...request('task_expired_login'),
    onConnected: () => {
      resumedState = readConnectorPortalStatus('profile', 'task_expired_login')
    }
  }
  await openConnectorPortal(input)
  await vi.waitFor(() =>
    expect(readConnectorPortalStatus('profile', input.taskId)).toBe('awaiting-login')
  )
  first.contents.getURL.mockReturnValue(`${origin}/`)
  first.contents.executeJavaScriptInIsolatedWorld.mockResolvedValue({
    challenge: false,
    signOut: true
  })
  first.read.mockResolvedValueOnce(portalDocument(`${origin}/`, dashboard))
  first.contents.emit('did-finish-load')
  await vi.waitFor(() => expect(resumedState).toBe('connected'))

  resumedState = undefined
  const second = mockPortal(portalDocument(`${origin}/Account/Login`, challenge))
  expireConnectorPortalSession('other-profile', input.taskId, origin)
  expireConnectorPortalSession('profile', input.taskId, 'https://other.example.com')
  expect(hasConnectedConnectorPortal('profile', origin)).toBe(true)
  expireConnectorPortalSession('profile', input.taskId, origin)
  expect(hasConnectedConnectorPortal('profile', origin)).toBe(false)
  expect(getConnectorPortalDiscovery('profile', input.taskId)).toBeUndefined()
  await openConnectorPortal(input)
  await vi.waitFor(() =>
    expect(readConnectorPortalStatus('profile', input.taskId)).toBe('awaiting-login')
  )
  second.contents.getURL.mockReturnValue(`${origin}/`)
  second.contents.executeJavaScriptInIsolatedWorld.mockResolvedValue({
    challenge: false,
    signOut: true
  })
  second.read.mockResolvedValueOnce(portalDocument(`${origin}/`, dashboard))
  second.contents.emit('did-finish-load')
  await vi.waitFor(() => expect(resumedState).toBe('connected'))
})

it('does not activate an Easy CMD catalogue without its editable ordering qualification', async () => {
  const { contents, read, postReadForm } = mockPortal(
    portalDocument(`${origin}/Account/Login`, challenge)
  )
  const input = request('task_catalogue')
  await openConnectorPortal(input)
  await vi.waitFor(() =>
    expect(readConnectorPortalStatus('profile', input.taskId)).toBe('awaiting-login')
  )
  contents.getURL.mockReturnValue(`${origin}/`)
  contents.executeJavaScriptInIsolatedWorld.mockResolvedValue({ challenge: false, signOut: true })
  read.mockResolvedValueOnce(
    portalDocument(
      `${origin}/`,
      `<a class="navbar-brand" href="/">Easy CMD</a>
    <a href="/Home/SelectClient">Nouvelle commande</a><a href="/Account/Logout">Déconnexion</a>`
    )
  )
  contents.emit('did-finish-load')
  await vi.waitFor(() =>
    expect(hasConnectedConnectorPortal(input.profileId, input.origin)).toBe(true)
  )

  read.mockImplementation(async () =>
    portalDocument(
      `${origin}/Home/PasserCommande`,
      `<input id="clientID" type="hidden" value="123">
    <input type="text" id="idCommande_text" value="CM000000"><div id="modalDesFamilles"></div>
    <script src="/Scripts/passerCommande_articles_1.js?version=2"></script>`
    )
  )
  const replies = {
    getListeFamilles: { familles: [{ idFamille: 12, libelle: 'Produits' }] },
    getListeSousFamilles: { sousFamille: [{ idFamille: 21, libelle: 'Fromages' }] },
    getListeArticles: { articles: [{ idArticle: 213, libelle: 'Comté', articlePrixVenteHT: 7.5 }] }
  }
  for (const [route, result] of Object.entries(replies)) {
    const reply = Response.json({ success: true, ...result })
    Object.defineProperty(reply, 'url', { value: `${origin}/Home/${route}` })
    postReadForm.mockResolvedValueOnce(reply)
  }
  const discovery = getConnectorPortalDiscovery('profile', input.taskId)!
  await expect(verifyEasyCmdActivation(input, discovery, () => true, vi.fn())).rejects.toThrow()
  await expect(
    verifyEasyCmdActivation(
      { ...input, origin: 'https://other.example.com' },
      discovery,
      () => true,
      vi.fn()
    )
  ).resolves.toBeNull()
})

it('resumes the same task after portal login and shares only constrained read observations', async () => {
  const { contents, read, readUrl } = mockPortal(
    portalDocument(`${origin}/Account/Login`, challenge)
  )
  const input = request('task_first')
  await openConnectorPortal(input)
  await vi.waitFor(() =>
    expect(readConnectorPortalStatus('profile', 'task_first')).toBe('awaiting-login')
  )
  await expect(readConnectorPortalEvidence('profile', 'task_first')).rejects.toThrow()

  contents.getURL.mockReturnValue(`${origin}/`)
  contents.executeJavaScriptInIsolatedWorld.mockResolvedValue({ challenge: false, signOut: true })
  read.mockResolvedValueOnce(portalDocument(`${origin}/`, dashboard))
  contents.emit('did-finish-load')
  await vi.waitFor(() =>
    expect(hasConnectedConnectorPortal(input.profileId, input.origin)).toBe(true)
  )
  expect(hasConnectedConnectorPortal('profile', origin)).toBe(true)

  const observation = await readConnectorPortalEvidence('profile', 'task_first')
  expect(observation.links).toEqual([
    { path: '/Orders', label: 'Commandes' },
    { path: '/Home/SelectClient', label: 'Nouvelle commande' }
  ])
  expect(observation.publicSites).toEqual([
    { origin: 'https://catalogue-fournisseur.fr', label: 'Site public' },
    { origin: 'https://www.catalogue-alternatif.fr', label: 'www.catalogue-alternatif.fr' },
    { origin: 'https://www.catalogue-identification.fr', label: 'www.catalogue-identification.fr' }
  ])
  expect(observation.buttons).toContainEqual({
    label: 'Nouvelle commande',
    type: 'link',
    path: '/Home/SelectClient'
  })
  expect(observation.buttons).toContainEqual({
    label: 'Ajouter un produit',
    type: 'button',
    selector: 'button[data-action]'
  })
  expect(observation.forms).toEqual([
    {
      path: '/Products/Search',
      method: 'GET',
      fields: [{ name: 'query', type: 'input' }],
      buttons: [
        { label: 'Chercher les produits', type: 'submit', selector: 'button#searchProducts' }
      ]
    }
  ])
  expect(JSON.stringify(observation)).not.toMatch(/private-|embedded-secret|Action masquée/)
  expect(observation.scripts).toEqual(['/scripts/catalogue.js'])
  const discovery = getConnectorPortalDiscovery('profile', 'task_first')!
  read.mockResolvedValueOnce(
    new Response(`$.ajax({url: '/Products/List', type: 'POST'});`, {
      headers: { 'Content-Type': 'application/javascript' }
    })
  )
  await expect(discovery.readScript('/scripts/catalogue.js', () => true)).resolves.toMatchObject({
    path: '/scripts/catalogue.js',
    routes: [{ path: '/Products/List', method: 'POST' }]
  })
  await expect(discovery.readScript('/scripts/unobserved.js', () => true)).rejects.toThrow()
  await expect(
    readConnectorPortalEvidence('profile', 'task_first', '/Products/List')
  ).rejects.toThrow()
  await expect(
    readConnectorPortalEvidence('profile', 'task_first', '/Orders/Workflow')
  ).rejects.toThrow()
  await expect(
    readConnectorPortalEvidence('profile', 'task_first', '/Products/Search')
  ).rejects.toThrow()
  await expect(
    readConnectorPortalEvidence('profile', 'task_first', 'https://catalogue-fournisseur.fr')
  ).rejects.toThrow()
  await expect(
    readConnectorPortalEvidence('profile', 'task_first', '/Cart/RemoveItem')
  ).rejects.toThrow()
  await expect(
    readConnectorPortalEvidence('other-profile', 'task_first', '/Orders')
  ).rejects.toThrow()
  await expect(readConnectorPortalEvidence('profile', 'task_first', '/Unknown')).rejects.toThrow()
  read.mockResolvedValueOnce(portalDocument(`${origin}/Orders`, '<h1>Historique</h1>'))
  expect((await readConnectorPortalEvidence('profile', 'task_first', '/Orders')).headings).toEqual([
    { tag: 'h1', text: 'Historique' }
  ])

  const client = Object.assign(new EventEmitter(), {
    abort: vi.fn(),
    followRedirect: vi.fn(),
    end() {},
    setHeader() {}
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the HTTP owner uses only this emitter's abort, followRedirect, end and setHeader methods.
  vi.mocked(net.request).mockReturnValueOnce(client as unknown as ClientRequest)
  read.mockImplementationOnce((url) =>
    requestSupplierPortal(
      {
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mocked net.request receives this Session without accessing any members.
        session: {} as Session,
        name: 'Supplier',
        readUrl,
        lifetime: new AbortController().signal
      },
      new URL(url)
    )
  )
  const pending = readConnectorPortalEvidence('profile', 'task_first', '/Home/SelectClient')
  client.emit('redirect', 302, 'GET', `${origin}/DifferentPrivateStep`)
  await expect(pending).rejects.toBeInstanceOf(ConnectorPortalObservationRedirectError)

  const retry = request(input.taskId)
  await openConnectorPortal(retry)
})

it('retries invoice discovery when an order list could not be read', async () => {
  const { contents, read } = mockPortal(portalDocument(`${origin}/Account/Login`, challenge))
  const input = request('task_invoices')
  await openConnectorPortal(input)
  await vi.waitFor(() =>
    expect(readConnectorPortalStatus('profile', input.taskId)).toBe('awaiting-login')
  )
  contents.getURL.mockReturnValue(`${origin}/`)
  contents.executeJavaScriptInIsolatedWorld.mockResolvedValue({ challenge: false, signOut: true })
  read.mockResolvedValueOnce(
    portalDocument(
      `${origin}/`,
      `<a class="navbar-brand" href="/">Easy CMD</a>
       <a href="/Home/SelectClient">Nouvelle commande</a><a href="/Account/Logout">Déconnexion</a>`
    )
  )
  contents.emit('did-finish-load')
  await vi.waitFor(() =>
    expect(hasConnectedConnectorPortal(input.profileId, input.origin)).toBe(true)
  )

  const discovery = getConnectorPortalDiscovery('profile', input.taskId)!
  read.mockRejectedValueOnce(new Error('Le portail a dépassé le délai de réponse.'))
  read.mockResolvedValueOnce(
    portalDocument(`${origin}/Home/CommandesValide`, '<h1>Commandes validées</h1>')
  )
  await expect(discovery.readInvoiceEvidence(() => true)).resolves.toEqual({
    status: 'incomplete',
    listings: [],
    detailLinks: 0,
    orderLists: { validated: 'latest' },
    failedOrderProbes: ['pending'],
    failedInvoiceProbes: 0,
    pdfLessInvoiceLinks: 0
  })

  read.mockResolvedValueOnce(
    portalDocument(
      `${origin}/Home/CommandesEnAttente`,
      '<a href="/Documents/Invoices">Mes factures</a>'
    )
  )
  read.mockResolvedValueOnce(
    portalDocument(
      `${origin}/Documents/Invoices`,
      '<a href="/Documents/InvoicePdf?id=101">Facture 101</a>'
    )
  )
  const pdf = new Response('%PDF-1.4\n', { headers: { 'Content-Type': 'application/pdf' } })
  Object.defineProperty(pdf, 'url', { value: `${origin}/Documents/InvoicePdf?id=101` })
  read.mockResolvedValueOnce(pdf)
  await expect(discovery.readInvoiceEvidence(() => true)).resolves.toMatchObject({
    status: 'verified',
    source: {
      listPath: '/Documents/Invoices',
      pdfPath: '/Documents/InvoicePdf',
      idParameter: 'id'
    }
  })
})

it('finds a document route from an otherwise unreadable order detail during repair', async () => {
  const { read } = mockPortal(
    portalDocument(
      `${origin}/`,
      `
    <a class="navbar-brand" href="/">Easy CMD</a>
    <a href="/Home/SelectClient">Nouvelle commande</a>
    <a href="/Account/Logout">Déconnexion</a>`
    )
  )
  const discovery = await readConnectorDocumentDiagnosisPortal(request('task_repair'), () => true)
  await expect(discovery.readEvidence('/Home/SelectClient', () => true)).rejects.toThrow()
  read.mockResolvedValueOnce(
    portalDocument(
      `${origin}/Home/CommandesEnAttente`,
      `
    <a class="detail" data-url="/Home/_DetailCommande?idCommande=201&clientNom=private-account">Consulter</a>
    <a class="detail" data-url="/Home/_DetailCommande?idCommande=202&clientNom=private-account">Consulter</a>`
    )
  )
  read.mockResolvedValueOnce(
    portalDocument(
      `${origin}/Home/_DetailCommande?idCommande=201`,
      `
    <table><tr><th>Article</th><th>Quantité</th><th>Total HT</th></tr>
    <tr><td>Article privé</td><td>2</td><td>4,00 €</td></tr></table>`
    )
  )
  read.mockResolvedValueOnce(
    portalDocument(
      `${origin}/Home/_DetailCommande?idCommande=202`,
      `
    <a href="/Documents/Statements">Relevés des achats</a>`
    )
  )
  const orderEvidence = await discovery.readOrderEvidence('pending', () => true)
  expect(orderEvidence.documentDiagnosis).toMatchObject({
    detailsLinked: 2,
    detailsConsulted: 2,
    withLines: 1,
    withoutLines: 1,
    unreadable: 0,
    readLinks: ['/Documents/Statements']
  })
  expect(JSON.stringify(orderEvidence)).not.toMatch(
    /private-account|Article privé|idCommande|\b20[12]\b/
  )
  read.mockResolvedValueOnce(
    portalDocument(
      `${origin}/Documents/Statements`,
      '<a href="/Documents/Invoices">Mes factures</a>'
    )
  )
  await discovery.readEvidence('/Documents/Statements', () => true)
  read.mockResolvedValueOnce(
    portalDocument(`${origin}/Home/CommandesValide`, '<h1>Commandes validées</h1>')
  )
  read.mockResolvedValueOnce(
    portalDocument(
      `${origin}/Documents/Invoices`,
      '<a href="/Documents/InvoicePdf?id=746">Facture 746</a>'
    )
  )
  const pdf = new Response('%PDF-1.4\n', { headers: { 'Content-Type': 'application/pdf' } })
  Object.defineProperty(pdf, 'url', { value: `${origin}/Documents/InvoicePdf?id=746` })
  read.mockResolvedValueOnce(pdf)
  await expect(discovery.readInvoiceEvidence(() => true)).resolves.toMatchObject({
    status: 'verified',
    source: {
      listPath: '/Documents/Invoices',
      pdfPath: '/Documents/InvoicePdf',
      idParameter: 'id'
    }
  })
})

it('keeps a public home reached after a login screen in the waiting state', async () => {
  const publicPage = '<title>Public</title><a href="/Account/Login">Connexion</a>'
  const { contents, read } = mockPortal(portalDocument(`${origin}/`, publicPage))
  const input = request('task_public')
  await openConnectorPortal(input)
  await vi.waitFor(() =>
    expect(readConnectorPortalStatus('profile', 'task_public')).toBe('awaiting-login')
  )
  contents.getURL.mockReturnValue(`${origin}/`)
  contents.executeJavaScriptInIsolatedWorld.mockResolvedValue({ challenge: false, signOut: false })
  const publicHome = portalDocument(`${origin}/`, publicPage)
  read.mockResolvedValueOnce(publicHome)
  contents.emit('did-finish-load')
  await vi.waitFor(() => expect(publicHome.bodyUsed).toBe(true))
  expect(hasConnectedConnectorPortal('profile', origin)).toBe(false)
})

it('retains the verified session when the native resume fails', async () => {
  const { contents, read } = mockPortal(portalDocument(`${origin}/Account/Login`, challenge))
  const start = vi.fn().mockRejectedValue(new Error('Worker unavailable'))
  const input = request('task_resume', start)
  await openConnectorPortal(input)
  await vi.waitFor(() =>
    expect(readConnectorPortalStatus('profile', 'task_resume')).toBe('awaiting-login')
  )
  contents.getURL.mockReturnValue(`${origin}/`)
  contents.executeJavaScriptInIsolatedWorld.mockResolvedValue({ challenge: false, signOut: true })
  read.mockResolvedValueOnce(portalDocument(`${origin}/`, dashboard))
  contents.emit('did-finish-load')
  await vi.waitFor(() =>
    expect(readConnectorPortalStatus('profile', 'task_resume')).toBe('resume-failed')
  )
  const retry = request(input.taskId)
  await openConnectorPortal(retry)
  await vi.waitFor(() =>
    expect(readConnectorPortalStatus('profile', input.taskId)).toBe('connected')
  )
  expect(hasConnectedConnectorPortal('profile', origin)).toBe(true)
})
