import { createRequire } from 'node:module'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { verifyMacAppStorePayloadProofs } from './mac-app-store-payload-proofs.mjs'

const require = createRequire(import.meta.url)
const { createPackage } = require('@electron/asar')
const { writeDistributionBuildProof } = require('../../../pegolotti-distribution-build.cjs')

it('admits a sealed Store archive and refuses changed executable content before re-signing', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pegolotti-lite-proof.noindex-'))
  const sourceCommit = '1111111111111111111111111111111111111111'
  const source = join(directory, 'source')
  const appPath = join(directory, 'Pegolotti ADE.app')
  const archive = join(appPath, 'Contents/Resources/app.asar')
  try {
    await mkdir(join(source, 'resources/pegolotti'), { recursive: true })
    await writeFile(
      join(source, 'resources/pegolotti/product.json'),
      '{"appId":"com.fixture.lite"}\n'
    )
    await writeFile(join(source, 'package.json'), '{"version":"2.3.4"}\n')
    for (const target of ['main', 'preload', 'renderer', 'cli', 'shared']) {
      const output = join(source, 'out', target)
      await mkdir(output, { recursive: true })
      await writeFile(join(output, 'index.js'), 'export const available = true\n')
      writeDistributionBuildProof({
        directory: output,
        target,
        sourceCommit,
        channel: 'mac-app-store',
        files: ['index.js']
      })
    }
    await mkdir(join(appPath, 'Contents/Resources'), { recursive: true })
    await createPackage(source, archive)
    const accepted = join(directory, 'accepted')
    await mkdir(accepted)
    expect(() =>
      verifyMacAppStorePayloadProofs({
        appPath,
        root: source,
        sourceCommit,
        stagingDirectory: accepted
      })
    ).not.toThrow()
    await writeFile(join(source, 'out/main/index.js'), 'throw new Error("changed after sealing")\n')
    const changedApp = join(directory, 'Changed.app')
    await mkdir(join(changedApp, 'Contents/Resources'), { recursive: true })
    await createPackage(source, join(changedApp, 'Contents/Resources/app.asar'))
    const rejected = join(directory, 'rejected')
    await mkdir(rejected)
    expect(() =>
      verifyMacAppStorePayloadProofs({
        appPath: changedApp,
        root: source,
        sourceCommit,
        stagingDirectory: rejected
      })
    ).toThrow('The compiled main payload differs from its mac-app-store build proof')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
