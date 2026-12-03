import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it } from 'vitest'
import {
  clearOrcaCloudSession,
  getOrcaCloudSessionPath,
  readOrcaCloudSessionSnapshot
} from './profile-cloud-session-store'

it('does not restore a signed-out session from an earlier disk read', async () => {
  const captured = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  const readContents = async (path: string) => {
    const contents = await readFile(path, 'utf8')
    captured.resolve()
    await resume.promise
    return contents
  }
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-session-snapshot-'))
  const file = getOrcaCloudSessionPath('profile', root)
  const session = {
    accessToken: 'old-access',
    refreshToken: 'old-refresh',
    expiresAt: 123,
    capabilities: { refreshedAt: 123, flags: {} }
  }
  await mkdir(join(root, 'profiles', 'profile'), { recursive: true })
  await writeFile(
    file,
    JSON.stringify({
      version: 1,
      format: 'electron-safe-storage-v1',
      ciphertext: Buffer.from(`vitest-sealed:${JSON.stringify(session)}`).toString('base64')
    })
  )
  try {
    const reading = readOrcaCloudSessionSnapshot('profile', root, readContents)
    await captured.promise
    clearOrcaCloudSession('profile', root)
    resume.resolve()
    expect(await reading).toEqual({ status: 'missing', persistence: 'none' })
    expect(await readOrcaCloudSessionSnapshot('profile', root, readContents)).toEqual({
      status: 'missing',
      persistence: 'none'
    })
  } finally {
    resume.resolve()
    await rm(root, { recursive: true, force: true })
  }
})
