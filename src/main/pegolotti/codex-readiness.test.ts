import type * as FsPromises from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { readPegolottiCodexAccount } from './codex-readiness'

const credentialRead = vi.hoisted(() => ({
  path: '',
  run: async (): Promise<string> => ''
}))

vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof FsPromises>()
  return {
    ...fs,
    readFile: (
      path: Parameters<typeof FsPromises.readFile>[0],
      options: Parameters<typeof FsPromises.readFile>[1]
    ) => (path === credentialRead.path ? credentialRead.run() : fs.readFile(path, options))
  }
})

it('keeps account readiness pending while the selected credential file is being read', async () => {
  const home = join(tmpdir(), 'pegolotti-selected-account-readiness')
  const entered = Promise.withResolvers<'reading'>()
  const release = Promise.withResolvers<string>()
  credentialRead.path = join(home, 'auth.json')
  credentialRead.run = () => {
    entered.resolve('reading')
    return release.promise
  }
  const readiness = readPegolottiCodexAccount({}, () => home)
  try {
    await expect(Promise.race([entered.promise, readiness.then(() => 'finished')])).resolves.toBe(
      'reading'
    )
  } finally {
    release.resolve('{"auth_mode":"apikey","OPENAI_API_KEY":"fixture-only"}')
  }
  await expect(readiness).resolves.toBe('signed_in')
})
