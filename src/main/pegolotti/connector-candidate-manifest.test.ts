import { expect, it } from 'vitest'
import {
  parseConnectorCandidateManifest,
  type ConnectorManifestIssue
} from './connector-candidate-manifest'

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
