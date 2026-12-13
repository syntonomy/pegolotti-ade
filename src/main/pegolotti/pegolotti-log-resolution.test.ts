import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { withPegolottiRequestDatabase } from './database-worker/pegolotti-request-database'
import { resolvePegolottiLogEpisodes } from './pegolotti-log-resolution'
import { PegolottiLogStore } from './pegolotti-logs'

it('closes a connector review only after a complete import by a delivery activated after it', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-log-review-'))
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const journal = new PegolottiLogStore(root, '42.0.0')
    const supplierId = 'connector-0123456789abcdef'
    vi.setSystemTime(new Date('2026-12-10T00:57:00.000Z'))
    const review = journal.recordConnectorReview({
      supplierId,
      reason: 'Couverture des promotions partielle.',
      replacesDispatchId: 'ctx_aaaaaaaaaaaa'
    })
    vi.setSystemTime(new Date('2026-12-13T17:00:00.000Z'))
    const imported = (startedAt: string, dispatchId?: string, activatedAt = '') =>
      withPegolottiRequestDatabase(join(root, 'maintenance.sqlite3'), {}, (db) =>
        resolvePegolottiLogEpisodes(
          db,
          { succeeded: ['catalogue'], supplierId, startedAt },
          dispatchId ? { dispatchId, activatedAt } : undefined
        )
      )
    const resolvedAt = () => journal.get(review.id)?.resolvedAt
    const after = '2026-12-13T16:50:00.000Z'

    imported(after)
    imported(after, 'ctx_aaaaaaaaaaaa', '2026-12-09T00:00:00.000Z')
    imported(after, 'ctx_bbbbbbbbbbbb', '2026-12-10T00:00:00.000Z')
    imported('2026-12-10T00:30:00.000Z', 'ctx_cccccccccccc', '2026-12-10T03:52:00.000Z')
    expect(resolvedAt()).toBeUndefined()

    imported(after, 'ctx_cccccccccccc', '2026-12-10T03:52:00.000Z')
    expect(resolvedAt()).toBe('2026-12-13T17:00:00.000Z')
  } finally {
    vi.useRealTimers()
    await rm(root, { recursive: true, force: true })
  }
})
