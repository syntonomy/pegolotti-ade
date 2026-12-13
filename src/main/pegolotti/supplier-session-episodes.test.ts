import { expect, it, vi } from 'vitest'
import { SupplierSessionEpisodes } from './supplier-session-episodes'

it('logs a login loss once per episode', () => {
  const forward = vi.fn()
  const episodes = new SupplierSessionEpisodes(forward)
  const loss = { code: 'login-required', operation: 'collection', supplierId: 'khadispal' } as const

  episodes.report(loss)
  episodes.report({ ...loss, operation: 'promotions' })
  episodes.report({ ...loss, operation: 'connection' })
  expect(forward).toHaveBeenCalledTimes(1)

  episodes.close('khadispal')
  episodes.report(loss)
  expect(forward).toHaveBeenCalledTimes(2)
})
