import { expect, it } from 'vitest'
import {
  PEGOLOTTI_STORAGE_CRASH_LOOP,
  PEGOLOTTI_STORAGE_TIMEOUT,
  PegolottiStorageUnavailable
} from '../pegolotti/database-worker/pegolotti-storage-unavailable'
import { pegolottiToolReader } from './pegolotti-supplier-mcp-access'
import { journalPegolottiToolFailures, PegolottiToolRefusal } from './pegolotti-tool-failure'

const errorOf = (output: { content: { text: string }[]; isError?: true }) => {
  expect(output.isError).toBe(true)
  return JSON.parse(output.content[0].text).erreur
}

it('tells the agent whether to retry later, report a missing right or report missing data', async () => {
  let allowed = true
  const read = pegolottiToolReader(
    () => ({}),
    () => allowed
  )
  const failing = (error: unknown) => () => {
    throw error
  }

  expect(errorOf(await read('metro', failing(new PegolottiStorageUnavailable('busy'))))).toBe(
    'retry_later'
  )
  const timeout = new Error(PEGOLOTTI_STORAGE_TIMEOUT)
  expect(errorOf(await read('metro', failing(new PegolottiStorageUnavailable(timeout))))).toBe(
    'retry_later'
  )
  expect(
    errorOf(await read('metro', failing(new PegolottiStorageUnavailable(timeout, true))))
  ).toBe('write_unconfirmed')
  const crashLoop = new Error(PEGOLOTTI_STORAGE_CRASH_LOOP)
  expect(errorOf(await read('metro', failing(new PegolottiStorageUnavailable(crashLoop))))).toBe(
    'internal_error'
  )
  expect(
    errorOf(await read('metro', failing(new PegolottiToolRefusal('data_missing', 'Absent.'))))
  ).toBe('data_missing')
  expect(errorOf(await read('metro', failing(new TypeError('boom'))))).toBe('internal_error')
  allowed = false
  expect(errorOf(await read('metro', () => 'never read'))).toBe('access_missing')
})

it('journals an internal tool failure for the owner and closes it at the next success', async () => {
  const service = {}
  const journal: unknown[] = []
  journalPegolottiToolFailures(service, (event) => journal.push(event))
  const read = pegolottiToolReader(
    () => service,
    () => true
  )

  await read('metro', () => {
    throw new PegolottiToolRefusal('data_missing', 'Absent.')
  })
  expect(journal).toEqual([])
  await read('metro', () => {
    throw new TypeError('boom')
  })
  await read('metro', () => 'read')
  await read('metro', () => 'read')
  expect(journal).toEqual([
    { code: 'agent-tool-failed', operation: 'agent', supplierId: 'metro' },
    {
      succeeded: ['agent'],
      startedAt: expect.any(String),
      codes: ['agent-tool-failed'],
      supplierId: 'metro'
    }
  ])
})

it('closes an entry a previous session left open at the first success', async () => {
  const service = {}
  const journal: unknown[] = []
  journalPegolottiToolFailures(service, (event) => journal.push(event))
  const read = pegolottiToolReader(
    () => service,
    () => true
  )

  await read('metro', () => 'read')
  await read('metro', () => 'read')
  expect(journal).toEqual([
    {
      succeeded: ['agent'],
      startedAt: expect.any(String),
      codes: ['agent-tool-failed'],
      supplierId: 'metro'
    }
  ])
})
