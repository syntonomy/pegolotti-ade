import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const {
  assertDistributionPackagingTarget,
  distributionOutputDirectory,
  verifyDistributionBuildProofs
} = createRequire(import.meta.url)('../../pegolotti-distribution-build.cjs')

it('keeps distribution outputs separate and refuses another channel or modified JavaScript', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-distributions.noindex-'))
  try {
    const outputDirectory = distributionOutputDirectory(root, 'mac-app-store')
    for (const target of ['main', 'preload', 'renderer', 'cli', 'shared']) {
      const directory = join(outputDirectory, target)
      await mkdir(directory, { recursive: true })
      await writeFile(join(directory, 'entry.js'), 'console.log("final")\n')
      await writeFile(
        join(directory, 'pegolotti-distribution-build.json'),
        JSON.stringify({
          schemaVersion: 1,
          target,
          distribution: 'mac-app-store',
          sourceCommit: 'release-commit',
          files: {
            'entry.js': '1c37c03a719aa3011479a1b365aac414ab0a013b439b543524af3e50b06b5989'
          }
        })
      )
    }
    const options = {
      root,
      outputDirectory,
      channel: 'mac-app-store',
      sourceCommit: 'release-commit'
    }
    expect(() => verifyDistributionBuildProofs(options)).not.toThrow()
    expect(() => verifyDistributionBuildProofs({ ...options, channel: 'direct' })).toThrow(
      /not a current direct build/
    )
    expect(() => verifyDistributionBuildProofs({ ...options, channel: 'microsoft-store' })).toThrow(
      /not a current microsoft-store build/
    )
    expect(() =>
      verifyDistributionBuildProofs({
        root,
        channel: 'direct',
        sourceCommit: 'release-commit'
      })
    ).toThrow(/Rebuild the main JavaScript/)
    const extra = join(outputDirectory, 'renderer', 'extra.js')
    await writeFile(extra, 'console.log("stale")\n')
    expect(() => verifyDistributionBuildProofs(options)).toThrow(/JavaScript inventory differs/)
    await rm(extra)
    await writeFile(join(outputDirectory, 'renderer', 'entry.js'), 'console.log("changed")\n')
    expect(() => verifyDistributionBuildProofs(options)).toThrow(/payload differs/)
  } finally {
    await rm(root, { force: true, recursive: true })
  }
})

it('rejects store output packaged through a direct installer and the inverse', () => {
  expect(() => assertDistributionPackagingTarget('direct', 'win32', ['nsis'])).not.toThrow()
  expect(() =>
    assertDistributionPackagingTarget('microsoft-store', 'win32', ['appx'])
  ).not.toThrow()
  expect(() => assertDistributionPackagingTarget('mac-app-store', 'mas', ['mas'])).not.toThrow()
  expect(() => assertDistributionPackagingTarget('direct', 'win32', ['appx'])).toThrow()
  expect(() => assertDistributionPackagingTarget('direct', 'mas', ['mas'])).toThrow()
  expect(() => assertDistributionPackagingTarget('microsoft-store', 'win32', ['nsis'])).toThrow()
  expect(() => assertDistributionPackagingTarget('mac-app-store', 'darwin', ['dmg'])).toThrow()
})
