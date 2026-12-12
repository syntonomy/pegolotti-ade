import { expect, it } from 'vitest'
import {
  PEGOLOTTI_STORAGE_CRASH_LOOP,
  PEGOLOTTI_STORAGE_TIMEOUT,
  PegolottiStorageUnavailable
} from '../pegolotti/database-worker/pegolotti-storage-unavailable'
import { pegolottiToolReader } from './pegolotti-supplier-mcp-access'
import { PegolottiToolRefusal } from './pegolotti-tool-failure'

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
