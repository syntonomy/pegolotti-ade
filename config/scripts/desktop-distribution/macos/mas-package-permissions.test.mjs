import {
  chmod,
  link,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import {
  prepareMasPackagePermissions,
  verifyMasPackagePermissions
} from './mas-package-permissions.mjs'

it.skipIf(process.platform === 'win32')(
  'makes private package files readable without making data executable or writable',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'pegolotti-mas-permissions.noindex-'))
    try {
      const app = join(root, 'Fixture.app')
      const contents = join(app, 'Contents')
      await mkdir(contents, { recursive: true })
      await chmod(contents, 0o700)
      const profile = join(contents, 'embedded.provisionprofile')
      const marker = join(contents, '.pnpm-needs-build')
      const executable = join(contents, 'executable')
      await writeFile(profile, 'fixture provisioning data', { mode: 0o600 })
      await writeFile(marker, '', { mode: 0o600 })
      await writeFile(executable, '#!/bin/sh\nexit 0\n', { mode: 0o700 })
      await symlink('Contents', join(app, 'Current'))

      expect(() => verifyMasPackagePermissions(app)).toThrow('not publicly readable')
      prepareMasPackagePermissions(app)
      verifyMasPackagePermissions(app)

      expect((await lstat(profile)).mode & 0o777).toBe(0o644)
      expect((await lstat(marker)).mode & 0o777).toBe(0o644)
      expect((await lstat(executable)).mode & 0o777).toBe(0o755)
      expect((await lstat(contents)).mode & 0o777).toBe(0o755)
      expect(await readFile(profile, 'utf8')).toBe('fixture provisioning data')
      expect(await readFile(executable, 'utf8')).toBe('#!/bin/sh\nexit 0\n')
      expect((await lstat(join(app, 'Current'))).isSymbolicLink()).toBe(true)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }
)

it.skipIf(process.platform === 'win32')(
  'rejects escaping links before changing any bundle or outside permissions',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'pegolotti-mas-permissions.noindex-'))
    try {
      const app = join(root, 'Fixture.app')
      await mkdir(app)
      const privateFile = join(app, 'a-private-file')
      const outside = join(root, 'outside-file')
      await writeFile(privateFile, '', { mode: 0o600 })
      await writeFile(outside, '', { mode: 0o600 })
      await symlink(outside, join(app, 'z-escaping-link'))

      expect(() => prepareMasPackagePermissions(app)).toThrow('escapes its signed bundle')
      expect((await lstat(privateFile)).mode & 0o777).toBe(0o600)
      expect((await lstat(outside)).mode & 0o777).toBe(0o600)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }
)

it.skipIf(process.platform === 'win32')(
  'refuses a permission change shared with a file outside the bundle',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'pegolotti-mas-permissions.noindex-'))
    try {
      const app = join(root, 'Fixture.app')
      await mkdir(app)
      const privateFile = join(app, 'a-private-file')
      const outside = join(root, 'outside-file')
      await writeFile(privateFile, '', { mode: 0o600 })
      await writeFile(outside, '', { mode: 0o600 })
      await link(outside, join(app, 'z-hardlink'))

      expect(() => prepareMasPackagePermissions(app)).toThrow('hardlinked Store file')
      expect((await lstat(privateFile)).mode & 0o777).toBe(0o600)
      expect((await lstat(outside)).mode & 0o777).toBe(0o600)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }
)
