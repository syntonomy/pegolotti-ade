import { expect, it } from 'vitest'
import {
  parseConnectorCandidateManifest,
  inspectConnectorCandidateManifest,
  type ConnectorManifestIssue
} from './connector-candidate-manifest'
import { foreignPortalPromotionRecipe } from './connector-recipe-foreign-portal.test-support'

const request = {
  runId: 'run_manifest',
  taskId: 'task_manifest',
  status: 'dispatched',
  name: 'Fournisseur fictif',
  origin: 'https://supplier.example.com',
  seedOrigin: 'https://supplier.example.com',
  portal: 'https://supplier.example.com/',
  requiresPortalPreview: false
} satisfies Parameters<typeof parseConnectorCandidateManifest>[1]

it('explains rejected manifest fields without echoing supplied values or unknown keys', () => {
  const candidate = {
    version: 1,
    name: request.name,
    origin: request.origin,
    loginPath: '/compte',
    routes: { account: '/compte', catalogue: '/catalogue', orders: '/commandes' },
    orderSource: 'portal',
    invoiceImport: { mode: 'manual', reason: 'Factures non publiées.' },
    htmlDom: { catalogue: true },
    queryParameters: { catalogueCursor: 'page' }
  }
  let issues: ConnectorManifestIssue[] = []
  const report = (details: ConnectorManifestIssue[]) => {
    issues = details
  }
  expect(parseConnectorCandidateManifest(JSON.stringify(candidate), request, report)).toBe(
    'manifest-invalid'
  )
  expect(issues.map(({ path }) => path)).toEqual([
    ['htmlDom', 'catalogue'],
    ['routes', 'cart'],
    ['routes', 'cartMutation'],
    ['recipe']
  ])
  expect(
    parseConnectorCandidateManifest(
      JSON.stringify({ ...candidate, FICTITIOUS_PRIVATE_KEY: 'FICTITIOUS_PRIVATE_VALUE' }),
      request,
      report
    )
  ).toBe('manifest-invalid')
  expect(issues).toContainEqual(expect.objectContaining({ code: 'unrecognized_keys', path: [] }))
  expect(JSON.stringify(issues)).not.toContain('FICTITIOUS_PRIVATE')
})

const promotionCandidate = {
  version: 1,
  name: request.name,
  origin: request.origin,
  loginPath: '/compte',
  routes: {
    account: '/compte',
    catalogue: '/catalogue',
    orders: '/commandes',
    cart: '/basket',
    cartMutation: '/basket/lines'
  },
  orderSource: 'portal',
  ...foreignPortalPromotionRecipe
} as const

const repairRequest = {
  ...request,
  repair: {
    supplierId: 'connector-0123456789abcdef',
    incidentId: '00000000-0000-4000-8000-000000000001',
    replacesDispatchId: 'ctx_previous',
    operation: 'catalogue'
  }
} satisfies Parameters<typeof inspectConnectorCandidateManifest>[1]

function parsedPromotionCandidate(candidate: unknown) {
  const parsed = parseConnectorCandidateManifest(JSON.stringify(candidate), request)
  if (typeof parsed === 'string') {
    throw new Error(parsed)
  }
  return parsed
}

const promotionManifest = parsedPromotionCandidate(promotionCandidate)
const unavailableManifest = parsedPromotionCandidate({
  ...promotionCandidate,
  promotions: { mode: 'unavailable', reason: 'Le relevé courant reste à vérifier.' },
  recipe: { ...promotionCandidate.recipe, promotionChecks: undefined }
})

function activeStore(manifest = unavailableManifest) {
  return {
    activeDelivery: async () => ({
      id: repairRequest.repair.supplierId,
      dispatchId: repairRequest.repair.replacesDispatchId,
      commit: 'sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      manifest
    })
  }
}

it('admits catalogue-derived promotions while preserving other repair bindings', async () => {
  for (const operation of ['catalogue', 'promotions', 'orders'] as const) {
    expect(
      await inspectConnectorCandidateManifest(
        JSON.stringify(promotionCandidate),
        { ...repairRequest, repair: { ...repairRequest.repair, operation } },
        activeStore()
      )
    ).toMatchObject({ version: 1, promotions: { mode: 'catalogue', coverage: 'listed' } })
  }
})

it('keeps promotion additions scoped to existing read and write sources', async () => {
  for (const candidate of [
    { ...promotionCandidate, routes: { ...promotionCandidate.routes, catalogue: '/new-feed' } },
    { ...promotionCandidate, queryParameters: { catalogueCursor: 'new-page' } },
    {
      ...promotionCandidate,
      responses: { ...promotionCandidate.responses, catalogue: undefined },
      programs: { catalogue: { source: 'return {};', reads: [{ path: '/new-feed' }] } }
    },
    { ...promotionCandidate, routes: { ...promotionCandidate.routes, cartMutation: '/new-cart' } },
    { ...promotionCandidate, orderEntry: 'direct-order' }
  ]) {
    parsedPromotionCandidate(candidate)
    expect(
      await inspectConnectorCandidateManifest(
        JSON.stringify(candidate),
        repairRequest,
        activeStore()
      )
    ).toBe('repair-contract-changed')
  }
})

it('rejects removal or reduction of an existing promotion guarantee', async () => {
  for (const promotions of [
    { mode: 'unavailable', reason: 'Le relevé ne sera plus effectué.' },
    { mode: 'catalogue', coverage: 'partial' }
  ]) {
    const candidate = {
      ...promotionCandidate,
      promotions,
      recipe: {
        ...promotionCandidate.recipe,
        ...(promotions.mode === 'unavailable' && { promotionChecks: undefined })
      }
    }
    expect(
      await inspectConnectorCandidateManifest(
        JSON.stringify(candidate),
        repairRequest,
        activeStore(promotionManifest)
      )
    ).toBe('repair-contract-changed')
  }
})

it('holds an owner-requested next version to the active connector contract', async () => {
  const nextVersion = { ...request, nextVersion: true }
  const cartMoved = {
    ...promotionCandidate,
    routes: { ...promotionCandidate.routes, cart: '/new-basket' }
  }
  parsedPromotionCandidate(cartMoved)
  expect(
    await inspectConnectorCandidateManifest(
      JSON.stringify(cartMoved),
      nextVersion,
      activeStore(promotionManifest)
    )
  ).toBe('repair-contract-changed')
  expect(
    await inspectConnectorCandidateManifest(JSON.stringify(cartMoved), nextVersion, {
      activeDelivery: async () => null
    })
  ).toMatchObject({ routes: { cart: '/new-basket' } })
})
