import { beforeEach, expect, it, vi } from 'vitest'
import { invokeConnectorNativeRepair } from './pegolotti-codex-connector-native-repair'

const origin = 'https://supplier.example.com'
const fixture = vi.hoisted(() => ({ clientId: '123', wide: false, overflow: false }))
beforeEach(() => {
  fixture.clientId = '123'
  fixture.wide = false
  fixture.overflow = false
})
const page = `<input id="clientID" value="123"><input type="text" id="idCommande_text" value="CM000000">
  <div id="modalDesFamilles"></div><script src="/Scripts/passerCommande_articles_1.js"></script>`

function response(body: string, url: string, type: string) {
  return Object.defineProperty(new Response(body, { headers: { 'content-type': type } }), 'url', {
    value: url
  })
}

vi.mock('./pegolotti-connector-activation', () => ({
  pegolottiConnectorStoreForProfile: () => ({
    revision: () => 1,
    activeDelivery: async () => ({
      dispatchId: 'bundled:task_111111111111',
      verifiedAccountKey: '7b04b434fa99ef6f5bfdb364bd5ca350286e7722277c86f93d6fc19dc9f2cbb1',
      manifest: {
        version: 4,
        protocol: 'easycmd',
        name: 'Fournisseur',
        origin: 'https://supplier.example.com'
      }
    })
  })
}))
vi.mock('../pegolotti/supplier-connectors', () => ({
  createSupplierConnector: () => ({
    session: { close() {} },
    adapter: {
      verifyAccount: async () => '7b04b434fa99ef6f5bfdb364bd5ca350286e7722277c86f93d6fc19dc9f2cbb1'
    }
  })
}))
vi.mock('../pegolotti/connector-portal-observation', () => ({
  createConnectorObservationSession: () => ({
    home: '/',
    paths: new Set(['/']),
    blockedPaths: new Set(),
    formReadPaths: new Set(),
    scriptPages: new Map(),
    documentReads: new Map(),
    prestaBrowsePaths: new Set(),
    capabilityEvidence: new Map(),
    session: {
      close() {},
      read: async () =>
        response(
          page.replace('value="123"', `value="${fixture.clientId}"`),
          `${origin}/Home/PasserCommande`,
          'text/html'
        ),
      postReadForm: async (url: string, form: URLSearchParams) => {
        const family = form.get('idFamille')
        const data = url.endsWith('/getListeFamilles')
          ? {
              familles: fixture.wide
                ? [
                    ...Array.from({ length: fixture.overflow ? 201 : 160 }, (_, index) => ({
                      idFamille: 1000 + index,
                      libelle: 'Famille'
                    })),
                    { idFamille: 10, libelle: 'Frais' }
                  ]
                : [
                    { idFamille: 10, libelle: 'Frais' },
                    { idFamille: 20, libelle: 'Secs' }
                  ]
            }
          : url.endsWith('/getListeSousFamilles')
            ? { sousFamille: family === '10' ? [{ idFamille: 11, libelle: 'Fruits' }] : [] }
            : { articles: [{ idArticle: 42, libelle: 'Pommes', articlePrixVenteHT: 2 }] }
        return response(JSON.stringify({ success: true, ...data }), url, 'application/json')
      }
    }
  }),
  observeConnectorPortalPage: async () => ({
    evidence: {
      path: '/',
      title: 'Portail',
      text: '',
      catalogueProtocol: 'easycmd',
      links: [],
      publicSites: [],
      buttons: [],
      forms: [],
      structure: []
    }
  })
}))
vi.mock('./pegolotti-codex-connector-native-activation', () => ({
  invokeConnectorNativeActivation: vi.fn()
}))
vi.mock('./pegolotti-codex-connector-workflow-observation', () => ({
  checkpointConnectorPortalObservation: async () => {}
}))

it('reobserves catalogue ancestry across separate repair calls and rejects unknown selections', async () => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this fixture implements only the dispatched-task reader used by native repair authority.
  const runtime = {
    getOrchestrationDb: () => ({ getTask: () => ({ status: 'dispatched' }) })
  } as unknown as Parameters<typeof invokeConnectorNativeRepair>[0]
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this fixture supplies the task, replacement and ownership fields read at the native repair boundary.
  const scope = {
    profileId: 'restaurant',
    dispatchId: 'ctx_222222222222',
    workerSessionId: 'worker',
    request: {
      taskId: 'task_222222222222',
      runId: 'run-native',
      name: 'Fournisseur',
      status: 'dispatched',
      origin,
      portal: `${origin}/`,
      repair: {
        supplierId: 'connector-0123456789abcdef',
        replacesDispatchId: 'bundled:task_111111111111',
        reviewId: '33333333-3333-4333-8333-333333333333'
      }
    },
    isCurrent: () => true,
    isCoordinatorCurrent: () => true
  } as Parameters<typeof invokeConnectorNativeRepair>[1]
  const owner = { sessionId: 'worker', workspaceId: 'folder', fence: 7 }
  const invoke = async (input: Parameters<typeof invokeConnectorNativeRepair>[4]) => {
    const result = await invokeConnectorNativeRepair(
      runtime,
      scope,
      owner,
      {
        ...owner,
        arguments: input,
        signal: new AbortController().signal,
        acquisitionGeneration: 'acquisition',
        threadId: 'thread',
        turnId: 'turn',
        callId: 'call'
      },
      input
    )
    return { success: result.success, evidence: JSON.parse(result.text) }
  }
  await expect(invoke({ catalogue: 'familles' })).resolves.toMatchObject({
    success: true,
    evidence: {
      count: 2,
      rows: [
        { id: '10', label: 'Frais' },
        { id: '20', label: 'Secs' }
      ]
    }
  })
  fixture.wide = true
  await expect(invoke({ catalogue: 'sous-familles', famille: '10' })).resolves.toMatchObject({
    success: true,
    evidence: { count: 1, rows: [{ id: '11', label: 'Fruits' }] }
  })
  await expect(invoke({ catalogue: 'articles', famille: '11' })).resolves.toMatchObject({
    success: true,
    evidence: { count: 1, rows: [{ id: '42', label: 'Pommes', priceHt: 2 }] }
  })
  await expect(invoke({ catalogue: 'sous-familles', famille: '9999' })).resolves.toMatchObject({
    success: false
  })
  await expect(invoke({ catalogue: 'articles', famille: '9999' })).resolves.toMatchObject({
    success: false
  })
  fixture.overflow = true
  await expect(invoke({ catalogue: 'articles', famille: '9999' })).resolves.toMatchObject({
    success: false,
    evidence: { diagnostic: { code: 'live-read-budget-exceeded' } }
  })
  await expect(invoke({ catalogue: 'sous-familles', famille: '10' })).resolves.toMatchObject({
    success: true,
    evidence: { count: 1, rows: [{ id: '11', label: 'Fruits' }] }
  })
  fixture.clientId = '456'
  await expect(invoke({ catalogue: 'familles' })).resolves.toMatchObject({ success: false })
})
