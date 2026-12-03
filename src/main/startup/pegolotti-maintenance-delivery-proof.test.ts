import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import { pegolottiMaintenanceDeliveryProof } from './pegolotti-maintenance-delivery-proof'

it('keeps its own writes authorized and refuses stale journal or caller authority', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-native-delivery-'))
  const logs = new PegolottiLogStore(root, '1.0.0+aaaaaaaaaaaa')
  const request = {
    incidentBuild: '1.0.0+aaaaaaaaaaaa',
    scope: {
      profileId: 'restaurant',
      incidentId: 'incident',
      taskId: 'task',
      dispatchId: 'dispatch'
    },
    source: {
      status: 'checks-required',
      worktreeId: 'worker',
      baseCommit: 'a'.repeat(40),
      commit: 'b'.repeat(40)
    }
  } as const
  try {
    const proof = pegolottiMaintenanceDeliveryProof(logs, () => true)
    await proof.journal.recordSourceReview(request)
    expect((await proof.journal.readSourceReview(request.scope))?.reportedCommitMatchesBase).toBe(
      true
    )
    const changed = logs.maintenanceDelivery.recordSourceReview({
      ...request,
      source: { ...request.source, commit: 'c'.repeat(40) }
    })
    await expect(proof.journal.recordSourceReview(request)).rejects.toThrow(
      'La preuve de livraison ou son autorisation a changé.'
    )
    await changed
    expect((await logs.maintenanceDelivery.readSourceReview(request.scope))?.source.commit).toBe(
      'cccccccccccccccccccccccccccccccccccccccc'
    )
    let current = true
    const origin = pegolottiMaintenanceDeliveryProof(logs, () => current)
    const pending = origin.journal.recordSourceReview(request)
    current = false
    await expect(pending).rejects.toThrow('La preuve de livraison ou son autorisation a changé.')
    expect((await logs.maintenanceDelivery.readSourceReview(request.scope))?.source.commit).toBe(
      'cccccccccccccccccccccccccccccccccccccccc'
    )
  } finally {
    logs.dispose()
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  }
})
