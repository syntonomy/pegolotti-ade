import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import {
  preparePublicationPreview,
  verifyPublicationPreview
} from './prepare-store-publication-preview.mjs'

const {
  distributionOutputDirectory,
  prepareDistributionCliResources,
  writeDistributionBuildProof
} = createRequire(import.meta.url)('../../../pegolotti-distribution-build.cjs')
const roots = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function compiledPreview() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pegolotti-preview.noindex-')))
  roots.push(root)
  const sourceCommit = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  const outputDirectory = distributionOutputDirectory(root, 'microsoft-store')
  await mkdir(join(root, 'resources/plugins/launch'), { recursive: true })
  await mkdir(join(root, 'resources/pegolotti'), { recursive: true })
  await writeFile(join(root, 'package.json'), '{"version":"1.4.269"}')
  await writeFile(
    join(root, 'resources/pegolotti/product.json'),
    '{"name":"Pegolotti ADE","packageName":"pegolotti-ade"}'
  )
  await writeFile(join(root, 'resources/plugins/launch/index.json'), '{"plugins":[]}')
  await mkdir(join(root, 'native/windows-security/build/Release'), { recursive: true })
  await writeFile(
    join(root, 'native/windows-security/package.json'),
    '{"name":"@orca/windows-security","main":"index.js"}'
  )
  await writeFile(
    join(root, 'native/windows-security/index.js'),
    'module.exports = { fixture: true }\n'
  )
  await writeFile(join(root, 'native/windows-security/LICENSE'), 'Native package fixture license\n')
  const native = Buffer.alloc(96)
  native.write('MZ', 0)
  native.writeUInt32LE(64, 60)
  native.write('PE\0\0', 64)
  native.writeUInt16LE(0x8664, 68)
  native.write('preview-native-fixture', 72)
  await writeFile(
    join(root, 'native/windows-security/build/Release/orca_windows_security.node'),
    native
  )
  prepareDistributionCliResources({ root, outputDirectory })
  for (const target of ['main', 'preload', 'renderer', 'cli', 'shared']) {
    const directory = join(outputDirectory, target)
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, 'index.js'), 'module.exports = {}\n')
    writeDistributionBuildProof({
      directory,
      target,
      sourceCommit,
      channel: 'microsoft-store',
      files: ['index.js']
    })
  }
  return { root, outputDirectory, sourceCommit, architecture: 'x64', nativeFixture: native }
}

it('refuses changed resources, added files and stale ownership before reusing a preview', async () => {
  const options = await compiledPreview()
  const preview = await preparePublicationPreview(options)
  const resource = join(preview.packageRoot, 'resources/plugins/launch/index.json')
  await writeFile(resource, '{"plugins":["changed"]}')
  await expect(verifyPublicationPreview(options)).rejects.toThrow(
    'preview runtime resources changed'
  )
  await rm(resource)
  await expect(verifyPublicationPreview(options)).rejects.toThrow(
    'preview runtime resources changed'
  )
  await writeFile(resource, '{"plugins":[]}')
  const extra = join(preview.packageRoot, 'resources/plugins/launch/unowned.json')
  await writeFile(extra, '{}')
  await expect(preparePublicationPreview(options)).rejects.toThrow(
    'preview runtime resources changed'
  )
  await rm(extra)
  const owner = JSON.parse(await readFile(preview.ownerPath, 'utf8'))
  await writeFile(
    preview.ownerPath,
    JSON.stringify({ ...owner, sourceCommit: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' })
  )
  await expect(preparePublicationPreview(options)).rejects.toThrow(
    'preview ownership differs: sourceCommit'
  )
})

it('preserves an existing unowned package', async () => {
  const options = await compiledPreview()
  const packagePath = join(options.outputDirectory, '../package.json')
  await writeFile(packagePath, 'unique unowned data')
  await expect(preparePublicationPreview(options)).rejects.toThrow('unowned preview package root')
  expect(await readFile(packagePath, 'utf8')).toBe('unique unowned data')
})

it('preserves and seals the native package wrapper, binary and license', async () => {
  const options = await compiledPreview()
  const preview = await preparePublicationPreview(options)
  for (const [file, source] of Object.entries({
    'node_modules/@orca/windows-security/index.js': Buffer.from(
      'module.exports = { fixture: true }\n'
    ),
    'node_modules/@orca/windows-security/build/Release/orca_windows_security.node':
      options.nativeFixture,
    'node_modules/@orca/windows-security/LICENSE': Buffer.from('Native package fixture license\n')
  })) {
    const destination = join(preview.packageRoot, file)
    expect(await readFile(destination)).toEqual(source)
    await rm(destination)
    await expect(verifyPublicationPreview(options)).rejects.toThrow()
    await writeFile(destination, source)
    const altered = Buffer.from(source)
    altered[altered.length - 1] ^= 1
    await writeFile(destination, altered)
    await expect(verifyPublicationPreview(options)).rejects.toThrow()
    await writeFile(destination, source)
    await expect(verifyPublicationPreview(options)).resolves.toMatchObject({ architecture: 'x64' })
  }
})

it('refuses an unavailable or wrong-architecture native source before claiming a preview', async () => {
  const options = await compiledPreview()
  const source = join(
    options.root,
    'native/windows-security/build/Release/orca_windows_security.node'
  )
  const bytes = await readFile(source)
  await rm(source)
  await expect(preparePublicationPreview(options)).rejects.toThrow()
  await expect(readFile(join(options.outputDirectory, '../package.json'))).rejects.toMatchObject({
    code: 'ENOENT'
  })
  bytes.writeUInt16LE(0xaa64, 68)
  await writeFile(source, bytes)
  await expect(preparePublicationPreview(options)).rejects.toThrow()
  await expect(readFile(join(options.outputDirectory, '../package.json'))).rejects.toMatchObject({
    code: 'ENOENT'
  })
})
