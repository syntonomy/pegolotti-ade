import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import type * as FsPromises from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const grant = vi.hoisted(() => ({ container: '', destination: '', incoming: '', failWrite: false }))

vi.mock('../../../../shared/app-lifecycle/app-environment', () => ({
  getAppEnvironment: () => ({ getPath: () => grant.container })
}))

vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof FsPromises>()
  const privatePath = (path: unknown): boolean => {
    const subpath = relative(grant.container, String(path))
    return subpath === '' || (!subpath.startsWith('..') && !isAbsolute(subpath))
  }
  return {
    ...fs,
    rename: async (...args: Parameters<typeof fs.rename>) => {
      if (!args.every(privatePath)) {
        throw new Error('No directory grant for external rename')
      }
      return fs.rename(...args)
    },
    copyFile: async (...args: Parameters<typeof fs.copyFile>) => {
      if (!args.slice(0, 2).every((path) => privatePath(path) || path === grant.destination)) {
        throw new Error('No grant for a second external file')
      }
      if (grant.failWrite && args[0] === grant.incoming && args[1] === grant.destination) {
        await fs.writeFile(grant.destination, 'partial write')
        throw new Error('Interrupted export')
      }
      return fs.copyFile(...args)
    }
  }
})

import { promoteDownloadedFile } from './filesystem-download-promotion'

let root: string
let originalMas: PropertyDescriptor | undefined

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'pegolotti-mas-export.noindex-'))
  grant.container = join(root, 'container')
  grant.destination = join(root, 'invoice.pdf')
  grant.incoming = join(grant.container, 'incoming.download')
  grant.failWrite = false
  await mkdir(grant.container)
  await writeFile(grant.destination, 'old invoice')
  await writeFile(grant.incoming, 'new invoice')
  originalMas = Object.getOwnPropertyDescriptor(process, 'mas')
  Object.defineProperty(process, 'mas', { configurable: true, value: true })
})

afterEach(async () => {
  if (originalMas) {
    Object.defineProperty(process, 'mas', originalMas)
  } else {
    Reflect.deleteProperty(process, 'mas')
  }
  await rm(root, { recursive: true, force: true })
})

it('exports over the selected file without access to its directory or sibling files', async () => {
  await promoteDownloadedFile(grant.incoming, grant.destination, true)
  expect(await readFile(grant.destination, 'utf8')).toBe('new invoice')
  expect((await readdir(root)).sort()).toEqual(['container', 'invoice.pdf'])
  expect(await readdir(grant.container)).toEqual([])
})

it('restores the selected invoice if its replacement is interrupted', async () => {
  grant.failWrite = true
  await expect(promoteDownloadedFile(grant.incoming, grant.destination, true)).rejects.toThrow(
    'Interrupted export'
  )
  expect(await readFile(grant.destination, 'utf8')).toBe('old invoice')
  expect((await readdir(root)).sort()).toEqual(['container', 'invoice.pdf'])
  expect(await readdir(grant.container)).toEqual(['incoming.download'])
})
