import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DispatchContextRow } from '../runtime/orchestration/db/orchestration-records'
import { parseConnectorCandidateManifest } from './connector-candidate-manifest'
import { readPegolottiConnectorTaskRequest } from './connector-onboarding'
import { readConnectorWorkflowSummary } from './connector-workflow-plan'
import { recoverConnectorWorkflowTask } from './connector-workflow-recovery-task'
import type { ConnectorRecoveryWorker } from './connector-workflow-recovery-worker'
import { recoveryFixture } from './connector-workflow-recovery.test-fixture'

const start = 1_800_000_000_000
const minutes = (count: number) => start + count * 60_000
const origin = 'https://grossiste.example.com'

beforeEach(() => {
  vi.useFakeTimers({ now: start, toFake: ['Date'] })
})
afterEach(() => vi.useRealTimers())

/** One new supplier, one simulated worker: empty cart at Construire, spent AI quota, unanswered question. */
it('carries a new supplier creation through an empty cart, a spent AI quota and an unanswered question without the owner', async () => {
  const fixture = await recoveryFixture()
  try {
    const { db, task, coordinator, started, store, ports } = fixture
    const request = readPegolottiConnectorTaskRequest(ports.runtime, task.id)
    expect(request).toMatchObject({ origin, requiresCheckout: true })
    const emptyCartCandidate = {
      version: 1,
      name: 'Grossiste',
      origin,
      loginPath: '/connexion',
      routes: {
        account: '/mon-compte',
        catalogue: '/catalogue',
        orders: '/historique-commandes',
        cart: '/panier',
        cartMutation: '/panier/lignes'
      },
      invoiceImport: { mode: 'manual', reason: 'Factures envoyées par e-mail.' },
      orderSource: 'portal',
      portalPreview: {
        kind: 'html',
        path: '/catalogue',
        account: { kind: 'get', scriptId: 'buyer-state', path: ['buyer', 'key'] },
        products: { className: 'product' },
        recipe: {
          authenticatedHtml: `<title>Catalogue</title>
            <script type="application/json" id="buyer-state">{"buyer":{"key":42}}</script>
            <h2 class="product">Riz basmati 5 kg</h2>`,
          signedOutHtml: '<title>Catalogue</title><h2 class="product">Riz basmati 5 kg</h2>'
        }
      }
    }
    expect(
      parseConnectorCandidateManifest(JSON.stringify(emptyCartCandidate), request!)
    ).toMatchObject({ origin, routes: { cart: '/panier' } })
    expect(
      parseConnectorCandidateManifest(JSON.stringify(emptyCartCandidate), request!)
    ).not.toHaveProperty('checkout')

    const worker = {
      state: 'settled' as ConnectorRecoveryWorker['state'],
      waitReason: undefined as 'coordinator' | undefined,
      quotaResetsAt: minutes(120) as number | null
    }
    const workerOwner = { dispatchId: started.dispatch.id, sessionId: 'worker', fence: 3 }
    const at = (minute: number) =>
      recoverConnectorWorkflowTask({
        ...ports,
        coordinator,
        taskId: task.id,
        origin,
        now: () => minutes(minute),
        quotaHold: async () =>
          worker.quotaResetsAt !== null && worker.quotaResetsAt > minutes(minute)
            ? { resetsAt: worker.quotaResetsAt }
            : null,
        observe: async (dispatch: DispatchContextRow) => ({
          state: worker.state,
          key: `turn-${worker.state}`,
          owner: { ...workerOwner, dispatchId: dispatch.id },
          ...(worker.waitReason && { waitReason: worker.waitReason })
        })
      })
    const recovery = () => store.readWorkflow(task.id, origin)?.recovery

    await expect(at(0)).resolves.toBe('busy')
    expect(recovery()).toMatchObject({
      state: 'scheduled',
      code: 'ai-usage-limit',
      nextAt: minutes(120),
      attempts: 0
    })
    await expect(at(60)).resolves.toBe('busy')
    expect(db.getDispatchContext(task.id)?.id).toBe(started.dispatch.id)

    worker.quotaResetsAt = null
    worker.state = 'working'
    await expect(at(121)).resolves.toBe('busy')
    expect(recovery()).toMatchObject({ state: 'running', attempts: 0 })
    expect(db.getDispatchContext(task.id)?.id).toBe(started.dispatch.id)

    const { message } = db.createQuestion({
      runId: coordinator.runId,
      dispatchId: started.dispatch.id,
      askerHandle: 'worker',
      question: 'Le panier est vide : faut-il ajouter un article pour voir le récapitulatif ?'
    })
    worker.state = 'waiting-user'
    worker.waitReason = 'coordinator'
    await expect(at(130)).resolves.toBe('waiting-user')
    expect(recovery()).toMatchObject({ code: 'coordinator-answer-pending' })
    await expect(at(141)).resolves.toBe('waiting-user')
    const reminders = db
      .getAllMessages(`run:${coordinator.runId}`)
      .filter(({ type }) => type === 'escalation')
    expect(reminders).toHaveLength(1)
    expect(reminders[0].body).toContain('Le panier est vide')
    await expect(at(157)).resolves.toBe('waiting-user')
    expect(readConnectorWorkflowSummary(store.readWorkflow(task.id, origin)!)).toMatchObject({
      recovery: { state: 'waiting-user', code: 'agent-question-unanswered' },
      pendingQuestion: {
        text: 'Le panier est vide : faut-il ajouter un article pour voir le récapitulatif ?'
      }
    })

    db.answerQuestion({
      messageId: message.id,
      runId: coordinator.runId,
      body: 'Oui : la sonde panierReel ajoute un article puis rétablit le panier.',
      consumerGeneration: db.getRun(coordinator.runId)!.consumer_generation
    })
    worker.state = 'working'
    worker.waitReason = undefined
    await expect(at(160)).resolves.toBe('busy')
    const summary = readConnectorWorkflowSummary(store.readWorkflow(task.id, origin)!)
    expect(summary.recovery).toMatchObject({ state: 'running', attempts: 0 })
    expect(summary.pendingQuestion).toBeUndefined()
    expect(db.getDispatchContext(task.id)?.id).toBe(started.dispatch.id)
  } finally {
    await fixture.dispose()
  }
})
