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
import { deflateSync, gzipSync } from 'node:zlib'
import { runProcess } from '@orca/process-host'
import { expect, it } from 'vitest'
import {
  prepareMasPackagePermissions,
  verifyMasPackagePermissions,
  withMasPackagePermissions
} from './mas-package-permissions.mjs'
import { verifyMasInstallerPayloadPermissions } from './mas-installer-payload.mjs'

it.skipIf(process.platform === 'win32')(
  'packages public staging entries under a private caller and restores privacy after failure',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'pegolotti-mas-staging.noindex-'))
    const previous = process.umask(0o077)
    try {
      const staging = join(root, 'staging')
      await expect(
        withMasPackagePermissions(async () => {
          const result = await runProcess({
            program: process.execPath,
            args: [
              '-e',
              "const fs = require('node:fs'); fs.mkdirSync(process.argv[1]); fs.writeFileSync(process.argv[1] + '/payload', 'public application'); process.exitCode = 2",
              staging
            ],
            timeoutMs: 20000,
            maxOutputBytes: 8192
          })
          if (result.code !== 0) {
            throw new Error('Fixture packaging failed')
          }
        })
      ).rejects.toThrow('Fixture packaging failed')
      await mkdir(join(root, 'private-after-failure'))
      await writeFile(join(root, 'private-log'), 'private diagnostic')
      expect((await lstat(staging)).mode & 0o777).toBe(0o755)
      expect((await lstat(join(staging, 'payload'))).mode & 0o777).toBe(0o644)
      expect((await lstat(join(root, 'private-after-failure'))).mode & 0o777).toBe(0o700)
      expect((await lstat(join(root, 'private-log'))).mode & 0o777).toBe(0o600)
    } finally {
      process.umask(previous)
      await rm(root, { recursive: true, force: true })
    }
  }
)

it.skipIf(process.platform !== 'darwin')(
  'rejects a root-only installer payload even when the application entry is public',
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'pegolotti-mas-payload.noindex-'))
    try {
      for (const [mode, name] of [
        ['040700', 'private.pkg'],
        ['040755', 'public.pkg']
      ]) {
        const cpio = Buffer.from(
          `070707000000000000${mode}0000000000000000040000001530551500300000200000000000.\0` +
            '0707070000000000010407550000000000000000020000001530551500300001600000000000./Fixture.app\0' +
            '0707070000000000020000000000000000000000010000000000000000000001300000000000TRAILER!!!\0'
        )
        const payload = gzipSync(cpio)
        const table = Buffer.from(
          '<xar><toc><file><name>fixture.pkg</name><file><name>Payload</name><data>' +
            `<offset>0</offset><length>${payload.length}</length>` +
            '<encoding style="application/octet-stream"/></data></file></file></toc></xar>'
        )
        const compressedTable = deflateSync(table)
        const header = Buffer.alloc(28)
        header.write('xar!')
        header.writeUInt16BE(28, 4)
        header.writeUInt16BE(1, 6)
        header.writeBigUInt64BE(BigInt(compressedTable.length), 8)
        header.writeBigUInt64BE(BigInt(table.length), 16)
        await writeFile(join(directory, name), Buffer.concat([header, compressedTable, payload]))
      }
      expect(() => verifyMasInstallerPayloadPermissions(join(directory, 'private.pkg'))).toThrow(
        'The Store installer payload root is not publicly readable and traversable'
      )
      expect(() =>
        verifyMasInstallerPayloadPermissions(join(directory, 'public.pkg'))
      ).not.toThrow()
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }
)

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
