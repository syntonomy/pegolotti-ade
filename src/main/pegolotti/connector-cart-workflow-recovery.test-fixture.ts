import { expect } from 'vitest'
import type { SupplierAdapter } from './supplier-adapter'
import type { PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import {
  mutateConnectorWorkflow,
  type ConnectorWorkflowContext
} from './connector-workflow-authoring'
import {
  readConnectorWorkflowRecord,
  readOriginConnectorWorkflowRecords,
  saveConnectorWorkflowRecord
} from './connector-workflow-store'
import { SupplierPortalTransportError } from './supplier-failure-log'
import { connectorWorkflowRole, connectorWorkflowDigest } from './connector-workflow-plan'

export const recoveryManifest = pegolottiDeclarativeSupplierManifestSchema.parse({
  version: 1,
  name: 'Fournisseur',
  origin: 'https://grossiste.example.com',
  loginPath: '/login',
  routes: {
    account: '/account',
    catalogue: '/catalogue',
    orders: '/orders',
    cart: '/cart',
    cartMutation: '/cart'
  },
  orderSource: 'portal',
  invoiceImport: { mode: 'manual', reason: 'Pas de PDF.' }
})

export async function seedRecovery(context: ConnectorWorkflowContext) {
  await mutateConnectorWorkflow(context, (record) => {
    record.draft = { manifest: JSON.stringify(recoveryManifest), tests: [] }
    for (const role of [
      'account',
      'catalogue',
      'orders',
      'cart',
      'cartChange',
      'orderConditions'
    ] as const) {
      const entry = connectorWorkflowRole(record, role)
      entry.fixtureHash = entry.implementationHash
      for (const step of entry.steps) {
        Object.assign(step, { state: 'verified', blockedBy: [], proofKind: 'native-observation' })
      }
    }
    record.fixture = {
      manifestDigest: connectorWorkflowDigest(recoveryManifest),
      roleHashes: [],
      recipeProof: {
        source: 'fixture',
        session: 'verified',
        catalogue: ['references', 'prices', 'pagination'],
        invoices: { mode: 'manual', reason: 'Pas de PDF.' },
        orders: 'portal',
        cart: ['read', 'add', 'set-quantity', 'remove']
      }
    }
    for (const step of record.steps) {
      step.state = step.phase === 'recette-portail' ? 'running' : 'verified'
      step.blockedBy = []
    }
    record.cartProbeStarted = true
  })
}

export function recoveryPortal(context: ConnectorWorkflowContext, initialQuantity = 5) {
  const state = {
    quantity: initialQuantity,
    other: 2,
    price: 100,
    draft: 'draft-one',
    account: 'account',
    offline: false,
    failResponse: true,
    rejectWrites: false
  }
  const read = async (): Promise<PegolottiSupplierCart> => {
    if (state.offline) {
      throw new SupplierPortalTransportError('Lecture interrompue.')
    }
    return {
      supplierId: 'connector-0123456789abcdef',
      totalTaxBasis: 'HT',
      fulfillment: 'delivery',
      totalCents: state.quantity * state.price + state.other * 50,
      lines: [
        {
          id: 'preserved',
          productId: 'fruit',
          name: 'Fruit',
          quantity: state.other,
          amountCents: state.other * 50
        },
        ...(state.quantity
          ? [
              {
                id: 'dessert-line',
                productId: 'dessert',
                name: 'Dessert',
                quantity: state.quantity,
                amountCents: state.quantity * state.price
              }
            ]
          : [])
      ]
    }
  }
  const adapter: SupplierAdapter = {
    id: 'connector-0123456789abcdef',
    name: 'Fournisseur',
    description: '',
    verifyAccount: async () => {
      if (state.offline) {
        throw new SupplierPortalTransportError('Compte illisible.')
      }
      return state.account
    },
    catalogue: async () => ({
      products: [
        {
          id: 'dessert',
          name: 'Dessert',
          amountCents: 100,
          taxBasis: 'HT',
          minQuantity: 5,
          quantityStep: 5
        }
      ],
      nextCursor: null
    }),
    cart: {
      read,
      readWithContext: async () => ({
        cart: await read(),
        contextKey: [state.account, state.draft, 'delivery'],
        establishment: 'Établissement'
      }),
      async change(_account, change, _product, _expected, authorize) {
        if (state.rejectWrites) {
          throw new Error('Une lecture conforme ne doit pas écrire.')
        }
        await authorize?.()
        const receipt = await context.store.readWorkflow(context.taskId, context.origin)
        expect(receipt?.cartRecovery).toMatchObject({
          baseline: {
            cart:
              initialQuantity === 5
                ? { totalCents: 600, lines: [{ quantity: 2 }, { quantity: 5 }] }
                : { totalCents: 100, lines: [{ quantity: 2 }] }
          },
          pending: {
            beforeQuantity: state.quantity,
            quantity: change.kind === 'set-quantity' || change.kind === 'add' ? change.quantity : 0
          }
        })
        if (change.kind === 'set-variant') {
          throw new Error('Action inattendue.')
        }
        state.quantity = change.kind === 'remove' ? 0 : change.quantity
        if (state.failResponse) {
          state.failResponse = false
          state.offline = true
          throw new SupplierPortalTransportError('Écriture appliquée, réponse perdue.')
        }
        return read()
      }
    }
  }
  return { state, adapter }
}

export function recoveryStoreAt(root: string) {
  return {
    readWorkflow: (task: string, origin: string) => readConnectorWorkflowRecord(root, task, origin),
    readOriginWorkflows: (origin: string) => readOriginConnectorWorkflowRecords(root, origin),
    saveWorkflow: (record: Parameters<typeof saveConnectorWorkflowRecord>[1], revision: number) =>
      saveConnectorWorkflowRecord(root, record, revision)
  }
}
export function recoveryContextAt(root: string): ConnectorWorkflowContext {
  return {
    store: recoveryStoreAt(root),
    taskId: 'task_111111111111',
    origin: recoveryManifest.origin,
    owner: { dispatchId: 'ctx_111111111111', sessionId: 'worker', fence: 1 },
    current: () => true
  }
}
