import { expect, it } from 'vitest'
import { createOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import { agentSessionRecordFixture } from '../native-chat/testing/agent-session-record-test-fixture'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { readPegolottiConnectorRequests } from './connector-request-overview'
import { checkoutConnectorProtocol, connectorTaskId } from './connector-request-selection'
import { connectorRepairTaskId } from './connector-repair-task'
import { pegolottiConnectorIdForOrigin } from './connector-activation-record'

it('keeps failed and undispatched requests visible with the last historical chat and isolates owned runs', async () => {
  const db = new OrchestrationDb(':memory:')
  try {
    const sessionId = createOrcaSessionId(() => 'b5ad1a26-ddbb-442e-92f6-bb07bf239fa6')
    const run = db.createRun({
      objective: 'Création des connecteurs Pegolotti',
      coordinatorHandle: null,
      coordinatorPaneKey: null,
      coordinatorOrcaSessionId: sessionId
    })
    const foreign = db.createRun({
      objective: 'Autre profil',
      coordinatorHandle: null,
      coordinatorPaneKey: null,
      coordinatorOrcaSessionId: createOrcaSessionId(() => '9247dfc7-aa9f-45bc-9cbd-01cb08a41d93')
    })
    const task = db.db.prepare(`INSERT INTO tasks (id, run_id, spec, status, created_at)
      VALUES (?, ?, ?, ?, '2026-12-07 17:00:00')`)
    const failed = connectorTaskId(
      'Connecteur Pegolotti ADE https://dessert.example.com',
      run.id,
      checkoutConnectorProtocol
    )
    const pending = connectorTaskId(
      'Connecteur Pegolotti ADE https://primeur.example.com',
      run.id,
      checkoutConnectorProtocol
    )
    const unrelated = connectorTaskId(
      'Connecteur Pegolotti ADE https://prive.example.com',
      foreign.id,
      checkoutConnectorProtocol
    )
    task.run(
      failed,
      run.id,
      'Connecteur Pegolotti ADE https://dessert.example.com\nFournisseur demandé Desserts',
      'failed'
    )
    task.run(
      pending,
      run.id,
      'Connecteur Pegolotti ADE https://primeur.example.com\nFournisseur demandé Primeur',
      'ready'
    )
    task.run(
      unrelated,
      foreign.id,
      'Connecteur Pegolotti ADE https://prive.example.com\nFournisseur demandé Privé',
      'failed'
    )
    const dispatch = db.db.prepare(`INSERT INTO dispatch_contexts
      (id, task_id, run_id, creator_orca_session_id, assignee_orca_session_id, status, last_failure)
      VALUES (?, ?, ?, ?, ?, 'failed', 'DO NOT EXPOSE raw diagnostics')`)
    dispatch.run(
      'ctx_111111111111',
      failed,
      run.id,
      sessionId,
      '270a21f6-3f21-4c62-a130-beb9305f561f'
    )
    dispatch.run(
      'ctx_222222222222',
      failed,
      run.id,
      sessionId,
      'a39399c4-5c7f-4ec1-a31b-99f456a9c326'
    )
    const records = new Map(
      [
        sessionId,
        '270a21f6-3f21-4c62-a130-beb9305f561f',
        'a39399c4-5c7f-4ec1-a31b-99f456a9c326'
      ].map((id) => [
        id,
        agentSessionRecordFixture({
          sessionId: id,
          provider: 'codex',
          accountHome: { variable: 'CODEX_HOME', path: '/fixture/codex' },
          location: { workspaceId: 'folder:connectors' }
        })
      ])
    )
    const options: Parameters<typeof readPegolottiConnectorRequests>[0] = {
      runtime: { getOrchestrationDb: () => db },
      profileId: 'restaurant',
      coordinators: [
        { sessionId, runId: run.id, workspaceId: 'folder:connectors', connectorMode: 'native' }
      ],
      records: { getRecord: (id) => records.get(id) ?? null },
      readReceipt: async (id) =>
        id === 'ctx_222222222222'
          ? { status: 'rejected', reason: 'manifest-invalid' }
          : id === 'ctx_111111111111'
            ? { status: 'rejected', reason: 'recipe-failed' }
            : null,
      assertCurrent: () => {}
    }
    const result = await readPegolottiConnectorRequests(options)
    expect(result.requests.map(({ card }) => card.name).sort()).toEqual(['Desserts', 'Primeur'])
    expect(result.requests.find(({ card }) => card.name === 'Desserts')).toMatchObject({
      card: { task: { status: 'failed' } },
      conversation: {
        sessionId: 'a39399c4-5c7f-4ec1-a31b-99f456a9c326',
        worktreeId: 'folder:connectors'
      },
      failure: 'manifest-invalid'
    })
    expect(result.requests.find(({ card }) => card.name === 'Primeur')).toMatchObject({
      card: { task: { status: 'ready' } }
    })
    expect(result.requests.find(({ card }) => card.name === 'Primeur')).not.toHaveProperty(
      'conversation'
    )
    expect(result.requests.find(({ card }) => card.name === 'Primeur')).not.toHaveProperty(
      'failure'
    )
    const replacement = connectorTaskId(
      'Connecteur Pegolotti ADE https://dessert.example.com',
      run.id,
      checkoutConnectorProtocol,
      1
    )
    task.run(
      replacement,
      run.id,
      'Connecteur Pegolotti ADE https://dessert.example.com\nFournisseur demandé Desserts recréés\nRévision du connecteur 1',
      'ready'
    )
    const recreated = await readPegolottiConnectorRequests(options)
    expect(
      recreated.requests
        .filter(({ origin }) => origin === 'https://dessert.example.com')
        .map(({ card }) => card.name)
    ).toEqual(['Desserts recréés', 'Desserts'])
    const supplierId = pegolottiConnectorIdForOrigin('https://dessert.example.com')
    const incidentId = 'c0c6b88f-ab92-4842-afc0-812c7806719a'
    const repairId = connectorRepairTaskId(run.id, supplierId, incidentId)
    db.createTask({
      id: repairId,
      runId: run.id,
      spec: `Connecteur Pegolotti ADE https://dessert.example.com\nFournisseur demandé Desserts\nRéparation du connecteur ${supplierId} ${incidentId} ctx_222222222222\nOpération catalogue`
    })
    const repaired = await readPegolottiConnectorRequests(options)
    expect(repaired.requests.find(({ target }) => target.taskId === repairId)).toMatchObject({
      supplierId,
      repair: true,
      card: { name: 'Desserts', task: { status: 'ready' } },
      canCancel: true
    })
  } finally {
    db.close()
  }
})
