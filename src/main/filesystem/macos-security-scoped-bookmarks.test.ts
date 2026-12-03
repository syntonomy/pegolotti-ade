import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ profile: '' }))
vi.mock('electron', () => ({
  app: {
    getPath: () => state.profile,
    startAccessingSecurityScopedResource(bookmark: string) {
      if (bookmark === 'unavailable-authorization') {
        throw new Error('Authorization unavailable')
      }
      return () => {}
    }
  }
}))

let originalMas: PropertyDescriptor | undefined
const posixIt = process.platform === 'win32' ? it.skip : it
beforeEach(async () => {
  vi.resetModules()
  state.profile = await mkdtemp(join(tmpdir(), 'pegolotti-file-grants.noindex-'))
  originalMas = Object.getOwnPropertyDescriptor(process, 'mas')
  Object.defineProperty(process, 'mas', { configurable: true, value: true })
})
afterEach(async () => {
  if (originalMas) {
    Object.defineProperty(process, 'mas', originalMas)
  } else {
    Reflect.deleteProperty(process, 'mas')
  }
  await rm(state.profile, { recursive: true, force: true })
})

posixIt(
  'retains a private durable authorization without returning its bookmark to the renderer',
  async () => {
    const { retainMacSecurityScopedDialogSelection } =
      await import('./macos-security-scoped-bookmarks')
    expect(
      await retainMacSecurityScopedDialogSelection({
        canceled: false,
        filePaths: ['/restaurant/invoice.pdf'],
        bookmarks: ['invoice-authorization']
      })
    ).toEqual({ canceled: false, filePaths: ['/restaurant/invoice.pdf'] })
    const saved = join(state.profile, 'macos-security-scoped-bookmarks.json')
    expect(JSON.parse(await readFile(saved, 'utf8'))).toEqual({
      version: 1,
      bookmarks: [{ path: '/restaurant/invoice.pdf', bookmark: 'invoice-authorization' }]
    })
    expect((await stat(saved)).mode & 0o777).toBe(0o600)
  }
)

posixIt('preserves earlier authorizations if one selected file cannot be authorized', async () => {
  const saved = join(state.profile, 'macos-security-scoped-bookmarks.json')
  const previous = '{"version":1,"bookmarks":[{"path":"/restaurant","bookmark":"folder-grant"}]}'
  await writeFile(saved, previous)
  const { retainMacSecurityScopedDialogSelection } =
    await import('./macos-security-scoped-bookmarks')
  await expect(
    retainMacSecurityScopedDialogSelection({
      canceled: false,
      filePaths: ['/restaurant/first.pdf', '/restaurant/second.pdf'],
      bookmarks: ['first-authorization', 'unavailable-authorization']
    })
  ).rejects.toThrow('Authorization unavailable')
  expect(await readFile(saved, 'utf8')).toBe(previous)
  expect(await readdir(state.profile)).toEqual(['macos-security-scoped-bookmarks.json'])
})
