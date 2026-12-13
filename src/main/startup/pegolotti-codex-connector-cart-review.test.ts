import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { reviewConnectorCartEntry } from './pegolotti-codex-connector-cart-review'
import { recordConnectorWorkflowSource } from '../pegolotti/connector-workflow-authoring'
import {
  readConnectorWorkflowRecord,
  saveConnectorWorkflowRecord
} from '../pegolotti/connector-workflow-store'
import { describeConnectorPortalDocument } from '../pegolotti/connector-portal-evidence'
import { parseHtml } from '../pegolotti/supplier-html'
import { SupplierPortalContractError } from '../pegolotti/supplier-failure-log'
import { connectorCartQualificationIssue } from '../pegolotti/connector-cart-qualification'
import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'

it.each(['absent', 'envoi-direct'] as const)(
  'qualifies %s only from authenticated task sources and rejects a newly observed cart',
  async (classification) => {
    const root = await mkdtemp(join(tmpdir(), 'pegolotti-cart-review-'))
    const origin = 'https://supplier.example.com'
    const store = {
      readWorkflow: (task: string, url: string) => readConnectorWorkflowRecord(root, task, url),
      saveWorkflow: (record: Parameters<typeof saveConnectorWorkflowRecord>[1], revision: number) =>
        saveConnectorWorkflowRecord(root, record, revision)
    }
    let active = true
    let foundCart = false
    let revokeDuringRead = false
    const context = {
      store,
      origin,
      taskId: 'task_111111111111',
      owner: { dispatchId: 'ctx_111111111111', sessionId: 'worker', fence: 1 },
      current: () => active,
      requireCartQualification: true as const
    }
    const manifest: PegolottiConnectorManifest = {
      version: 1,
      mode: 'catalogue-read-only',
      catalogueCoverage: 'complete',
      name: 'Fournisseur',
      origin,
      loginPath: '/login',
      routes: { account: '/account', catalogue: '/catalogue' },
      invoiceImport: { mode: 'manual', reason: 'Pas de documents dans cette fixture.' },
      orderSource: 'invoice',
      checkout: { state: 'unavailable', reason: 'Pas de préparation réversible.' }
    }
    const discovery = {
      readEvidence: async () => {
        if (revokeDuringRead) {
          active = false
        }
        return describeConnectorPortalDocument(
          parseHtml(
            classification === 'absent'
              ? '<main><h1>Catalogue</h1><p>Commande par téléphone.</p></main>'
              : '<main><form method="post" action="/orders"><button>Envoyer la commande</button></form></main>'
          ),
          new URL('/catalogue', origin)
        ).evidence
      },
      readCapabilityRequirements: () =>
        foundCart
          ? [{ capability: 'cart' as const, state: 'verified' as const, source: '/catalogue' }]
          : []
    }
    const review = { classification, sources: ['/catalogue'], raison: 'Parcours examinés.' }
    try {
      await recordConnectorWorkflowSource({
        ...context,
        sourceUrl: `${origin}/catalogue`,
        authenticated: true
      })
      await expect(
        reviewConnectorCartEntry(context, { ...review, sources: ['/unread'] }, discovery)
      ).rejects.toBeInstanceOf(SupplierPortalContractError)
      await expect(
        reviewConnectorCartEntry(
          context,
          { ...review, sources: ['https://other.example.com/'] },
          discovery
        )
      ).rejects.toBeInstanceOf(SupplierPortalContractError)
      expect(
        connectorCartQualificationIssue(
          store.readWorkflow(context.taskId, origin),
          manifest,
          context.owner
        )
      ).toMatchObject({ code: 'cart-qualification-required' })
      revokeDuringRead = true
      await expect(reviewConnectorCartEntry(context, review, discovery)).rejects.toBeInstanceOf(
        SupplierPortalContractError
      )
      active = true
      revokeDuringRead = false
      await reviewConnectorCartEntry(context, review, discovery)
      expect(
        connectorCartQualificationIssue(
          store.readWorkflow(context.taskId, origin),
          manifest,
          context.owner
        )
      ).toBeNull()
      foundCart = true
      await expect(reviewConnectorCartEntry(context, review, discovery)).rejects.toBeInstanceOf(
        SupplierPortalContractError
      )
      expect(
        connectorCartQualificationIssue(
          store.readWorkflow(context.taskId, origin),
          manifest,
          context.owner
        )
      ).toMatchObject({ code: 'observed-capability-omitted' })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }
)
