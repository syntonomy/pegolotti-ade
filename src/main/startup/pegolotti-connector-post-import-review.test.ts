import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { getFollowUpDispatch } from '../runtime/orchestration/db/dispatch-context/worker-follow-up-lineage'
import { reviewConnectorPostImport } from './pegolotti-connector-post-import-review'
import { postImportReviewFixture } from './pegolotti-connector-post-import-review.test-fixture'
import { recoverConnectorWorkflowTask } from '../pegolotti/connector-workflow-recovery-task'

it('wakes a released delivery only after its durable import and promotion receipt, without reopening authoring', async () => {
  const fixture = await postImportReviewFixture()
  try {
    expect(fixture.db.getWorkerTerminalResource(fixture.resource.id)?.release_state).toBe(
      'released'
    )
    expect(await reviewConnectorPostImport(fixture.ports)).toBe(false)
    fixture.snapshot.catalogue.status = 'complete'
    expect(await reviewConnectorPostImport(fixture.ports)).toBe(false)
    fixture.snapshot.catalogue.promotionCheck = {
      status: 'done',
      runId: fixture.snapshot.catalogue.runId,
      checkedAt: fixture.snapshot.catalogue.updatedAt!,
      lastSuccessAt: fixture.snapshot.catalogue.updatedAt,
      coverage: 'partial',
      count: 1
    }
    const active = (await fixture.ports.readActive())!
    const previousKey = JSON.stringify([
      active.id,
      active.dispatchId,
      active.commit,
      active.manifest.origin,
      active.verifiedAccountKey,
      fixture.snapshot.catalogue.runId,
      fixture.snapshot.catalogue.updatedAt
    ])
    // The former receipt could settle even though a failed ancestor hid every connector tool.
    const previousRequest = {
      callerFingerprint: fixture.db.getOrCreateLocalMutationCallerFingerprint(),
      requestId: `pegolotti-post-import-${createHash('sha256')
        .update(JSON.stringify(['restaurant', previousKey]))
        .digest('hex')}`,
      method: 'orchestration.send',
      payloadHash: 'previous-review-with-unavailable-tools'
    }
    fixture.db.beginMutationReceipt(previousRequest)
    fixture.db.completeMutationReceipt({ ...previousRequest, receipt: '{"state":"ready"}' })
    const recover = () =>
      recoverConnectorWorkflowTask({
        runtime: fixture.ports.runtime,
        profileId: 'restaurant',
        coordinator: fixture.coordinator,
        taskId: fixture.source.task_id,
        origin: 'https://supplier.example.com',
        current: () => true,
        store: {
          readWorkflow: () => null,
          saveWorkflow: () => {
            throw new Error('The completed workflow must stay immutable.')
          }
        },
        readReceipt: () => ({
          status: 'activated',
          supplierId: 'connector-0123456789abcdef',
          commit: 'fixture'
        }),
        afterActivatedImport: async () => {
          await reviewConnectorPostImport(fixture.ports)
        },
        prepare: async () => {
          throw new Error('No authoring preparation after activation.')
        },
        observe: async () => {
          throw new Error('A released delivery needs no authoring owner.')
        },
        start: async () => {
          throw new Error('The completed authoring task must not restart.')
        },
        publish: () => {}
      })
    fixture.snapshot.supplier!.status = 'running'
    await recover()
    expect(getFollowUpDispatch(fixture.db, fixture.source.id)).toBeUndefined()
    fixture.snapshot.supplier!.status = 'done'
    await recover()
    const follow = getFollowUpDispatch(fixture.db, fixture.source.id)!
    expect(follow).toMatchObject({
      status: 'dispatched',
      follow_up_of_dispatch_id: fixture.source.id,
      creator_orca_session_id: 'e7e51caf-e6a1-4ca7-a423-07d34ef4866d'
    })
    expect(fixture.db.getTask(fixture.source.task_id)?.status).toBe('completed')
    await fixture.restart()
    await recover()
    expect(getFollowUpDispatch(fixture.db, fixture.source.id)?.id).toBe(follow.id)
  } finally {
    await fixture.dispose()
  }
})

it('does not verify a previous delivery catalogue while the new delivery has not imported its source', async () => {
  const fixture = await postImportReviewFixture()
  try {
    fixture.snapshot.catalogue.status = 'complete'
    fixture.snapshot.catalogue.promotionCheck = undefined
    fixture.snapshot.catalogue.updatedAt = '2020-01-01T00:00:00.000Z'
    expect(await reviewConnectorPostImport(fixture.ports)).toBe(false)
    expect(getFollowUpDispatch(fixture.db, fixture.source.id)).toBeUndefined()
  } finally {
    await fixture.dispose()
  }
})

it.each(['source', 'scan', 'account', 'owner'] as const)(
  'suppresses an import wake after %s drifts during qualification',
  async (drift) => {
    const fixture = await postImportReviewFixture()
    try {
      fixture.snapshot.catalogue.status = 'complete'
      fixture.snapshot.catalogue.promotionCheck = undefined
      fixture.afterRead(() => {
        if (drift === 'source') {
          fixture.replaceSource()
        }
        if (drift === 'scan') {
          fixture.snapshot.catalogue.runId = '12345678-1234-4234-8234-123456789012'
        }
        if (drift === 'account') {
          fixture.snapshot.accountMatches = false
        }
        if (drift === 'owner') {
          fixture.ports.current = () => false
        }
      })
      expect(await reviewConnectorPostImport(fixture.ports)).toBe(false)
      expect(getFollowUpDispatch(fixture.db, fixture.source.id)).toBeUndefined()
    } finally {
      await fixture.dispose()
    }
  }
)

it('reviews a delivery catalogue once, not again after each later scan', async () => {
  const fixture = await postImportReviewFixture()
  try {
    fixture.snapshot.catalogue.status = 'complete'
    fixture.snapshot.catalogue.promotionCheck = undefined
    const send = fixture.ports.send
    let sent = 0
    fixture.ports.send = async (...args) => {
      sent += 1
      await send(...args)
    }
    expect(await reviewConnectorPostImport(fixture.ports)).toBe(true)
    expect(sent).toBe(1)
    fixture.snapshot.catalogue.runId = '12345678-1234-4234-8234-123456789012'
    fixture.snapshot.catalogue.updatedAt = '2099-01-01T00:00:00.000Z'
    expect(await reviewConnectorPostImport(fixture.ports)).toBe(true)
    expect(sent).toBe(1)
  } finally {
    await fixture.dispose()
  }
})

it('retries a review whose send was interrupted once the next scan lands', async () => {
  const fixture = await postImportReviewFixture()
  try {
    fixture.snapshot.catalogue.status = 'complete'
    fixture.snapshot.catalogue.promotionCheck = undefined
    const send = fixture.ports.send
    fixture.ports.send = async (_coordinator, _dispatchId, requestId) => {
      fixture.db.beginMutationReceipt({
        callerFingerprint: fixture.db.getOrCreateLocalMutationCallerFingerprint(),
        requestId,
        method: 'orchestration.send',
        payloadHash: 'interrupted-before-restart'
      })
      throw new Error('interrupted')
    }
    await expect(reviewConnectorPostImport(fixture.ports)).rejects.toThrow('interrupted')
    fixture.ports.send = send
    fixture.snapshot.catalogue.runId = '12345678-1234-4234-8234-123456789012'
    fixture.snapshot.catalogue.updatedAt = '2099-01-01T00:00:00.000Z'
    expect(await reviewConnectorPostImport(fixture.ports)).toBe(true)
    expect(getFollowUpDispatch(fixture.db, fixture.source.id)).toBeDefined()
  } finally {
    await fixture.dispose()
  }
})

it('counts a review completed before catalogue revisions existed', async () => {
  const fixture = await postImportReviewFixture()
  try {
    fixture.snapshot.catalogue.status = 'complete'
    fixture.snapshot.catalogue.promotionCheck = undefined
    const active = (await fixture.ports.readActive())!
    const scan = JSON.stringify([
      active.id,
      active.dispatchId,
      active.commit,
      active.manifest.origin,
      active.verifiedAccountKey,
      fixture.snapshot.catalogue.runId,
      fixture.snapshot.catalogue.updatedAt
    ])
    const reviewed = {
      callerFingerprint: fixture.db.getOrCreateLocalMutationCallerFingerprint(),
      requestId: `pegolotti-post-import-${createHash('sha256')
        .update(JSON.stringify(['restaurant', 'completed-lineage-v2', scan]))
        .digest('hex')}`,
      method: 'orchestration.send',
      payloadHash: 'reviewed-by-a-previous-build'
    }
    fixture.db.beginMutationReceipt(reviewed)
    fixture.db.completeMutationReceipt({ ...reviewed, receipt: '{"state":"ready"}' })
    let sent = 0
    fixture.ports.send = async () => {
      sent += 1
    }
    expect(await reviewConnectorPostImport(fixture.ports)).toBe(true)
    fixture.snapshot.catalogue.runId = '12345678-1234-4234-8234-123456789012'
    fixture.snapshot.catalogue.updatedAt = '2099-01-01T00:00:00.000Z'
    expect(await reviewConnectorPostImport(fixture.ports)).toBe(true)
    expect(sent).toBe(0)
  } finally {
    await fixture.dispose()
  }
})
