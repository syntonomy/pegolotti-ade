// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { PegolottiLogPage } from '../../../../shared/pegolotti-logs'
import { usePegolottiLogPage } from './use-pegolotti-log-page'

const scope = vi.hoisted(() => ({ activeOrcaProfileId: 'restaurant', orcaProfileSwitching: false }))
vi.mock('@/store', () => ({ useAppStore: { getState: () => scope } }))

afterEach(cleanup)

function incident(id: string): PegolottiLogPage {
  return {
    items: [
      {
        id,
        code: 'incompatible-response',
        operation: 'catalogue',
        supplierId: 'metro',
        category: 'incident',
        build: '42.0.0',
        firstAt: '2026-11-21T10:00:00.000Z',
        lastAt: '2026-11-21T10:00:00.000Z',
        occurrences: 1,
        runId: null,
        httpStatus: null,
        retryAt: null
      }
    ],
    hasMore: false
  }
}

it('keeps an older page readable on an update and clears it when the profile changes', async () => {
  const older = incident('older-work')
  const other = incident('other-restaurant-work')
  let publish: () => void = () => {}
  const api = {
    logs: vi.fn().mockResolvedValueOnce(older).mockResolvedValueOnce(other),
    onLogsChange: (listener: () => void) => {
      publish = listener
      return () => {
        publish = () => {}
      }
    }
  }
  const filters = { supplierId: 'metro', offset: 40 } as const
  const { result, rerender } = renderHook(
    ({ profileId }) => usePegolottiLogPage(api, profileId, filters, 0, false),
    { initialProps: { profileId: 'restaurant' } }
  )
  await waitFor(() => expect(result.current.page?.items[0]?.id).toBe('older-work'))
  act(publish)
  expect(result.current.newer).toBe(true)
  expect(result.current.page?.items[0]?.id).toBe('older-work')
  scope.activeOrcaProfileId = 'other-restaurant'
  rerender({ profileId: 'other-restaurant' })
  expect(result.current.page).toBeNull()
  await waitFor(() => expect(result.current.page?.items[0]?.id).toBe('other-restaurant-work'))
  expect(result.current.newer).toBe(false)
})
