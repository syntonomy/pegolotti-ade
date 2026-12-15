import assert from 'node:assert/strict'
import { z } from 'zod'
import {
  connectorProgramRoles,
  type ConnectorProgramRole
} from '../../shared/pegolotti-connector-program'
import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import { runSupplierConnectorProgram } from './connector-program'
import { connectorProgramReadUrl } from './connector-program-read-route'
import { ConnectorRecipeFailure } from './connector-recipe-diagnostic'
import {
  ConnectorRecipeRequestFailure,
  connectorRecipeRequest
} from './connector-recipe-request-diagnostic'
import {
  declarativeAccount,
  declarativeCatalogue,
  declarativeCart,
  declarativeDispatchOffer,
  declarativeInvoices,
  declarativeOrders
} from './declarative-supplier-payloads'
import { pegolottiSupplierOrderConditionsSchema } from '../../shared/pegolotti-supplier-order-conditions'

export const connectorProgramOutputSchemas = {
  account: declarativeAccount.extend({ authenticated: z.literal(true) }),
  catalogue: declarativeCatalogue,
  offer: declarativeDispatchOffer,
  orders: declarativeOrders,
  invoices: declarativeInvoices,
  cart: declarativeCart,
  orderConditions: z.strictObject({ orderConditions: pegolottiSupplierOrderConditionsSchema })
}

const response = z.strictObject({
  path: z.string().min(1).max(2048),
  status: z.number().int().min(200).max(599).default(200),
  contentType: z.string().max(120).default('application/json'),
  body: z.string().max(128 * 1024)
})
export const connectorProgramTestSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  role: z.enum(connectorProgramRoles),
  input: z.json(),
  responses: z.array(response).max(100),
  writes: z
    .array(
      z.strictObject({
        path: z.string().min(1).max(2048),
        encoding: z.enum(['form', 'json']),
        body: z.json(),
        response: response.omit({ path: true })
      })
    )
    .max(10)
    .default([]),
  expected: z.json().optional(),
  expectedFailure: z.literal(true).optional()
})
export type ConnectorProgramTest = z.infer<typeof connectorProgramTestSchema>

const stockEvidenceKeys = ['reportedQuantity', 'orderAllowed', 'outOfStockOrderAllowed']
const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value)) : {}

// The catalogue saves the parsed stock, so a reported quantity must survive the contract.
function assertStockEvidenceSaved(role: ConnectorProgramRole, raw: unknown, parsed: unknown) {
  const products = (output: unknown) =>
    role === 'catalogue' ? [record(output).products].flat() : [record(output).product]
  const saved = products(parsed)
  products(raw).forEach((product, index) => {
    const evidence = record(record(product).stockEvidence)
    assert(
      Object.keys(evidence).every((key) => stockEvidenceKeys.includes(key)) &&
        (evidence.reportedQuantity == null ||
          record(record(saved[index]).stockEvidence).reportedQuantity != null),
      'La quantité de stock du script ne survit pas au contrat (champ mal placé ou hors bornes).'
    )
  })
}

export async function runConnectorProgramTest(
  manifest: PegolottiConnectorManifest,
  test: ConnectorProgramTest
): Promise<ConnectorProgramRole> {
  assert(manifest.version === 1 && manifest.programs?.[test.role], 'Le script testé est absent.')
  const path = (value: string) => {
    const url = new URL(value, manifest.origin)
    assert(
      [manifest.origin, ...(manifest.linkedOrigins ?? [])].includes(url.origin),
      'La fixture doit rester sur l’origine du fournisseur ou une boutique liée déclarée.'
    )
    assert(!url.username && !url.password && !url.hash, 'La fixture contient une adresse privée.')
    // A linked shop's fixtures keep their origin so they never answer a primary read.
    return (url.origin === manifest.origin ? '' : url.origin) + url.pathname + url.search
  }
  const readPath = (value: string) =>
    path(connectorProgramReadUrl(manifest, test.role, value)?.href ?? value)
  const replies = new Map<string, typeof test.responses>()
  for (const reply of test.responses) {
    const key = readPath(reply.path)
    replies.set(key, [...(replies.get(key) ?? []), reply])
  }
  const respond = (sample: Omit<(typeof test.responses)[number], 'path'>, url: string) => {
    const result = new Response(sample.body, {
      status: sample.status,
      headers: { 'content-type': sample.contentType }
    })
    Object.defineProperty(result, 'url', { value: new URL(url, manifest.origin).href })
    return result
  }
  let missing: ConnectorRecipeRequestFailure | undefined
  const read = async (value: string) => {
    const samples = replies.get(readPath(value))
    if (!samples?.length) {
      missing = new ConnectorRecipeRequestFailure(
        'fixture-request-missing',
        connectorRecipeRequest(value, manifest.origin)
      )
      throw missing
    }
    return respond(samples.length > 1 ? samples.shift()! : samples[0]!, value)
  }
  const writes = [...test.writes]
  const write = async (value: string, encoding: 'form' | 'json', body: unknown) => {
    const expected = writes.shift()
    assert(expected, 'Le script a proposé une écriture absente de la recette.')
    assert.equal(path(value), path(expected.path), 'La destination de l’écriture a changé.')
    assert.equal(encoding, expected.encoding, 'L’encodage de l’écriture a changé.')
    assert.deepEqual(body, expected.body, 'Le corps de l’écriture ne correspond pas à la fixture.')
    return respond(expected.response, value)
  }
  let result: unknown
  let failure: unknown
  try {
    result = await runSupplierConnectorProgram(
      manifest,
      test.role,
      test.input,
      {
        read,
        postCart: (url, body) => write(url, 'form', Object.fromEntries(body)),
        postJson: (url, body) => write(url, 'json', body),
        readRenderedDocument: async (url) => (await read(url)).text()
      },
      async () => {}
    )
    if (test.role !== 'cartChange') {
      const parsed = connectorProgramOutputSchemas[test.role].parse(result)
      if (test.role === 'catalogue' || test.role === 'offer') {
        assertStockEvidenceSaved(test.role, result, parsed)
      }
    }
  } catch (error) {
    failure = error
  }
  try {
    if (missing) {
      throw missing
    }
    if (test.expectedFailure) {
      assert(failure, 'Le script devait refuser cette fixture invalide.')
    } else {
      if (failure) {
        throw failure
      }
      if (test.role === 'cartChange') {
        assert(
          test.writes.length > 0,
          'Une fixture positive de modification doit confirmer une écriture panier.'
        )
      }
      assert(test.expected !== undefined, 'Déclare le résultat fictif attendu.')
      assert.deepEqual(
        result,
        test.expected,
        'Le résultat du script ne correspond pas à la fixture.'
      )
    }
    assert.equal(writes.length, 0, 'Une écriture attendue n’a pas été vérifiée.')
    return test.role
  } catch (error) {
    throw new ConnectorRecipeFailure('program', error)
  }
}
