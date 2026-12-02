import type * as FsPromises from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, it, vi } from 'vitest'
import { resolveCliCommands } from './node-cli-command-resolution'

const installerProbe = vi.hoisted(() => ({
  path: '',
  run: async (): Promise<{ isFile: () => boolean }> => ({ isFile: () => false })
}))

vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof FsPromises>()
  return {
    ...fs,
    stat: (path: string) => (path === installerProbe.path ? installerProbe.run() : fs.stat(path))
  }
})

it('leaves detection pending while a CLI file outside PATH is being checked', async () => {
  const home = resolve('unused-agent-home')
  const executable = join(home, '.volta', 'bin', 'test-agent.cmd')
  const entered = Promise.withResolvers<'checking'>()
  const release = Promise.withResolvers<void>()
  installerProbe.path = executable
  installerProbe.run = async () => {
    entered.resolve('checking')
    await release.promise
    return { isFile: () => true }
  }

  const detected = resolveCliCommands(['test-agent'], {
    platform: 'win32',
    homePath: home,
    pathEnv: '',
    skipPathSearch: true
  })
  try {
    await expect(
      Promise.race([entered.promise, Promise.resolve(detected).then(() => 'finished')])
    ).resolves.toBe('checking')
  } finally {
    release.resolve()
  }
  await expect(detected).resolves.toEqual(new Map([['test-agent', executable]]))
})
