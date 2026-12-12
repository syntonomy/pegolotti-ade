import { expect, it } from 'vitest'
import { recentSupplierCollection, supplierCollectionRetryAt } from './supplier-collection-retry'

const failed = (startedAt: string, finishedAt: string) => ({
  trigger: 'scheduled' as const,
  status: 'failed' as const,
  startedAt,
  finishedAt
})
const now = Date.parse('2026-12-09T07:30:00.000Z')

it('retries a failed scheduled collection three times within the morning', () => {
  const first = failed('2026-12-09T07:13:00.000Z', '2026-12-09T07:23:42.000Z')
  expect(supplierCollectionRetryAt([first], now)).toBe('2026-12-09T07:33:42.000Z')
  const second = failed('2026-12-09T07:33:42.000Z', '2026-12-09T07:35:00.000Z')
  expect(supplierCollectionRetryAt([second, first], now)).toBe('2026-12-09T08:05:00.000Z')
  const third = failed('2026-12-09T08:05:00.000Z', '2026-12-09T08:06:00.000Z')
  expect(supplierCollectionRetryAt([third, second, first], now)).toBe('2026-12-09T09:06:00.000Z')
  const fourth = failed('2026-12-09T09:06:00.000Z', '2026-12-09T09:07:00.000Z')
  expect(supplierCollectionRetryAt([fourth, third, second, first], now)).toBeNull()
})

it('starts a new retry series the next day and leaves manual or stale failures alone', () => {
  const yesterday = [
    failed('2026-12-08T09:06:00.000Z', '2026-12-08T09:07:00.000Z'),
    failed('2026-12-08T08:05:00.000Z', '2026-12-08T08:06:00.000Z'),
    failed('2026-12-08T07:33:00.000Z', '2026-12-08T07:35:00.000Z'),
    failed('2026-12-08T07:13:00.000Z', '2026-12-08T07:23:00.000Z')
  ]
  const today = failed('2026-12-09T07:13:00.000Z', '2026-12-09T07:20:00.000Z')
  expect(supplierCollectionRetryAt([today, ...yesterday], now)).toBe('2026-12-09T07:30:00.000Z')
  expect(supplierCollectionRetryAt([{ ...today, trigger: 'manual' }], now)).toBeNull()
  expect(supplierCollectionRetryAt(yesterday, now)).toBeNull()
})

it('lets a restart skip a full collection only after a recent success', () => {
  const noon = Date.parse('2026-12-12T12:00:00.000Z')
  const finished = (status: 'done' | 'failed', finishedAt: string) => [{ status, finishedAt }]
  expect(recentSupplierCollection(finished('done', '2026-12-12T07:00:00.000Z'), noon)).toBe(true)
  expect(recentSupplierCollection(finished('done', '2026-12-12T05:00:00.000Z'), noon)).toBe(false)
  expect(recentSupplierCollection(finished('failed', '2026-12-12T11:00:00.000Z'), noon)).toBe(false)
  expect(recentSupplierCollection([], noon)).toBe(false)
  const documents = {
    status: 'done',
    finishedAt: '2026-12-12T11:00:00.000Z',
    documentsOnly: true
  } as const
  expect(
    recentSupplierCollection([documents, ...finished('done', '2026-12-10T07:00:00.000Z')], noon)
  ).toBe(false)
})
