import { expect, it } from 'vitest'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { CONNECTOR_PROGRAM_AUTHORING_EXAMPLE } from './connector-program-authoring'
import {
  recordConnectorWorkflowObservation,
  saveConnectorWorkflowDraft
} from './connector-workflow-authoring'
import { connectorWorkflowDigest } from './connector-workflow-plan'
import { runPegolottiConnectorRecipe } from './connector-recipe'
import { recoverConnectorWorkflowTask } from './connector-workflow-recovery-task'
import { recoveryFixture } from './connector-workflow-recovery.test-fixture'

it('retains the rejected activation in the ordered workflow and hands its native diagnostic to the retry', async () => {
  const fixture = await recoveryFixture()
  try {
    const { ports, coordinator, started, task, store, db } = fixture
    const manifest = pegolottiDeclarativeSupplierManifestSchema.parse(
      CONNECTOR_PROGRAM_AUTHORING_EXAMPLE
    )
    const owner = { dispatchId: started.dispatch.id, sessionId: 'native-worker', fence: 7 }
    const context = { store, taskId: task.id, origin: manifest.origin, owner, current: () => true }
    await recordConnectorWorkflowObservation({ ...context, role: 'account', state: 'verified' })
    await recordConnectorWorkflowObservation({ ...context, role: 'catalogue', state: 'verified' })
    const record = await saveConnectorWorkflowDraft({ ...context, blob: JSON.stringify(manifest) })
    for (const role of record.roles) {
      role.fixtureHash = role.implementationHash
      for (const step of role.steps) {
        Object.assign(step, { state: 'verified', blockedBy: [], proofKind: 'native-read' })
      }
    }
    const digest = connectorWorkflowDigest(manifest)
    record.fixture = {
      manifestDigest: digest,
      roleHashes: record.roles.map(({ role, implementationHash }) => ({
        role,
        hash: implementationHash
      })),
      recipeProof: await runPegolottiConnectorRecipe(manifest)
    }
    record.portal = {
      manifestDigest: digest,
      owner,
      accountFingerprint: 'a'.repeat(64),
      verifiedAt: 1
    }
    store.saveWorkflow(record, record.revision)
    const input = {
      ...ports,
      coordinator,
      taskId: task.id,
      origin: manifest.origin,
      readReceipt: () => ({
        status: 'rejected' as const,
        reason: 'recipe-failed' as const,
        diagnostic: {
          stage: 'catalogue' as const,
          code: 'live-read-budget-exceeded',
          message: 'Budget exceeded.',
          lastRequest: { route: '/catalogue', queryKeys: ['page'] }
        }
      }),
      observe: async (dispatch: typeof started.dispatch) => ({
        state: dispatch.id === started.dispatch.id ? ('settled' as const) : ('working' as const),
        key: dispatch.id === started.dispatch.id ? 'activation-rejected' : 'replacement-worker',
        owner:
          dispatch.id === started.dispatch.id
            ? owner
            : {
                dispatchId: dispatch.id,
                sessionId: 'replacement-worker',
                fence: 8
              }
      })
    }
    expect(
      await recoverConnectorWorkflowTask({
        ...input,
        prepare: async () => ({ state: 'waiting-user', code: 'ai-configuration-required' })
      })
    ).toBe('waiting-user')
    expect(
      store
        .readWorkflow(task.id, manifest.origin)
        ?.steps.filter((step) => ['activer', 'importer'].includes(step.phase))
    ).toMatchObject([
      { phase: 'activer', state: 'needs-fix', diagnosticCode: 'live-read-budget-exceeded' },
      { phase: 'importer', state: 'locked', blockedBy: ['activer'] }
    ])
    expect(await recoverConnectorWorkflowTask(input)).toBe('resumed')
    expect(db.getDispatchContext(task.id)?.retry_of_dispatch_id).toBe(started.dispatch.id)
    const specification = db.getTask(task.id)!.spec
    expect(specification).toContain('"code":"live-read-budget-exceeded"')
    expect(specification).toContain('"lastRequest":{"route":"/catalogue","queryKeys":["page"]}')
  } finally {
    await fixture.dispose()
  }
})
