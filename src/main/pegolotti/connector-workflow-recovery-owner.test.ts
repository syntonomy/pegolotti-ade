import { expect, it } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { CONNECTOR_PROGRAM_AUTHORING_EXAMPLE } from './connector-program-authoring'
import { runPegolottiConnectorRecipe } from './connector-recipe'
import {
  recordConnectorWorkflowObservation,
  saveConnectorWorkflowDraft
} from './connector-workflow-authoring'
import { connectorWorkflowDigest, connectorWorkflowStep } from './connector-workflow-plan'
import { recoverConnectorWorkflowTask } from './connector-workflow-recovery-task'
import { recoveryFixture } from './connector-workflow-recovery.test-fixture'

it('reserves recovery under the observed new fence without mistaking discarded old live state for a changed draft', async () => {
  const fixture = await recoveryFixture()
  try {
    const { ports, coordinator, started, task, store, db } = fixture
    const manifest = pegolottiDeclarativeSupplierManifestSchema.parse(
      CONNECTOR_PROGRAM_AUTHORING_EXAMPLE
    )
    const blob = JSON.stringify(manifest)
    const owner = { dispatchId: started.dispatch.id, sessionId: 'native-worker', fence: 7 }
    const context = { store, taskId: task.id, origin: manifest.origin, owner, current: () => true }
    await recordConnectorWorkflowObservation({ ...context, role: 'account', state: 'verified' })
    await recordConnectorWorkflowObservation({ ...context, role: 'catalogue', state: 'verified' })
    const record = await saveConnectorWorkflowDraft({ ...context, blob })
    for (const role of record.roles) {
      role.fixtureHash = role.implementationHash
      Object.assign(connectorWorkflowStep(record, 'recette-fictive', role.role), {
        state: 'verified',
        proofKind: 'native-fixture',
        blockedBy: []
      })
    }
    record.fixture = {
      manifestDigest: connectorWorkflowDigest(manifest),
      roleHashes: record.roles.map(({ role, implementationHash }) => ({
        role,
        hash: implementationHash
      })),
      recipeProof: await runPegolottiConnectorRecipe(manifest)
    }
    Object.assign(connectorWorkflowStep(record, 'recette-portail'), {
      state: 'needs-fix',
      diagnosticCode: 'live-read-budget-exceeded',
      blockedBy: []
    })
    record.portal = {
      manifestDigest: connectorWorkflowDigest(manifest),
      owner,
      accountFingerprint: 'a'.repeat(64),
      verifiedAt: 1
    }
    store.saveWorkflow(record, record.revision)
    const outcome = await recoverConnectorWorkflowTask({
      ...ports,
      coordinator,
      taskId: task.id,
      origin: manifest.origin,
      prepare: async () => {
        expect(store.readWorkflow(task.id, manifest.origin)).toMatchObject({
          owner: { sessionId: 'native-worker', fence: 8 },
          draft: { manifest: blob }
        })
        expect(store.readWorkflow(task.id, manifest.origin)?.portal).toBeUndefined()
        return { state: 'ready', authenticated: false }
      },
      observe: async (dispatch) => ({
        state: dispatch.id === started.dispatch.id ? 'settled' : 'working',
        key: dispatch.id === started.dispatch.id ? 'same-worker-new-runtime' : 'replacement-worker',
        owner: {
          dispatchId: dispatch.id,
          sessionId: dispatch.id === started.dispatch.id ? 'native-worker' : 'replacement-worker',
          fence: dispatch.id === started.dispatch.id ? 8 : 9
        },
        current: () => true
      })
    })
    expect(outcome).toBe('resumed')
    expect(db.getDispatchContext(task.id)?.retry_of_dispatch_id).toBe(started.dispatch.id)
    const resumed = store.readWorkflow(task.id, manifest.origin)
    expect(resumed).toMatchObject({
      draft: { manifest: blob },
      recovery: { attempts: 1, state: 'running' },
      owner: { fence: 9, sessionId: 'replacement-worker' }
    })
    expect(resumed?.fixture?.recipeProof?.source).toBe('fixture')
    expect(resumed?.portal).toBeUndefined()
    expect(resumed?.steps.find(({ phase }) => phase === 'recette-portail')?.state).toBe('ready')
  } finally {
    await fixture.dispose()
  }
})
