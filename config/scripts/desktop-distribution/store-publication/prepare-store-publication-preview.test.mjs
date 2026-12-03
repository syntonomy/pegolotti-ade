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
  return { root, outputDirectory, sourceCommit }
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
