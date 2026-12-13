import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createEasyCmdCartSelection } from './easycmd-cart-selection'

const fixture = vi.hoisted(() => ({ root: '' }))

vi.mock('../orca-profiles/profile-storage-paths', async () => {
  const { join } = await import('node:path')
  return { getOrcaProfileDirectory: (profileId: string) => join(fixture.root, profileId) }
})

beforeEach(async () => {
  fixture.root = await mkdtemp(join(tmpdir(), 'pegolotti-easycmd-cart-selection-'))
})

afterEach(async () => {
  await rm(fixture.root, { recursive: true, force: true })
})

it('restores a selected draft only for its profile, supplier and account', async () => {
  const first = createEasyCmdCartSelection('profile-a', 'connector-1111111111111111')
  expect(await first.read('account-a')).toBeNull()
  await first.save('account-a', '135')
  await first.save('account-b', '246')

  const restored = createEasyCmdCartSelection('profile-a', 'connector-1111111111111111')
  expect(await restored.read('account-a')).toBe('135')
  expect(await restored.read('account-b')).toBe('246')
  await expect(
    createEasyCmdCartSelection('profile-a', 'connector-2222222222222222').read('account-a')
  ).resolves.toBeNull()
  await expect(
    createEasyCmdCartSelection('profile-b', 'connector-1111111111111111').read('account-a')
  ).resolves.toBeNull()

  await restored.save('account-a', null)
  expect(await first.read('account-a')).toBeNull()
  expect(await first.read('account-b')).toBe('246')
})

it('retains an uncertain creation across reloads until the draft is verified or cleared', async () => {
  const selection = createEasyCmdCartSelection('profile-a', 'connector-1111111111111111')
  await selection.markCreating('account-a')

  const restored = createEasyCmdCartSelection('profile-a', 'connector-1111111111111111')
  await expect(restored.read('account-a')).rejects.toThrow()
  expect(await restored.read('account-b')).toBeNull()

  await restored.save('account-a', '135')
  expect(await selection.read('account-a')).toBe('135')
  await selection.markCreating('account-a')
  await restored.save('account-a', null)
  expect(await selection.read('account-a')).toBeNull()
})

it('refuses invalid selections and does not replace corrupt or unreadable storage with an empty cart', async () => {
  expect(() => createEasyCmdCartSelection(' ', 'connector-1111111111111111')).toThrow()
  const selection = createEasyCmdCartSelection('profile-a', 'connector-1111111111111111')
  await expect(selection.read(' ')).rejects.toThrow()
  await expect(selection.save('', '135')).rejects.toThrow()
  for (const draftId of ['0', '01', '-1', '1.5', '9007199254740992', '12345678901234567']) {
    await expect(selection.save('account-a', draftId)).rejects.toThrow()
  }

  await selection.save('account-a', '135')
  const directory = join(fixture.root, 'profile-a', 'pegolotti-ade', 'easycmd-cart-selections')
  const [file] = await readdir(directory)
  const path = join(directory, file!)
  for (const contents of ['{', '0', '"0"', '"9007199254740992"', '{"draftId":"135"}']) {
    await writeFile(path, contents)
    await expect(selection.read('account-a')).rejects.toThrow()
  }
  await rm(path)
  await mkdir(path)
  await expect(selection.read('account-a')).rejects.toThrow()
  await expect(selection.markCreating('account-a')).rejects.toThrow()
})
