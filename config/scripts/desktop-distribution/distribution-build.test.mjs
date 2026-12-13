import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const {
  assertDistributionPackagingTarget,
  assertNotInstalledAppAgent,
  distributionOutputDirectory,
  verifyDistributionBuildProofs,
  writeDistributionBuildProof
} = createRequire(import.meta.url)('../../pegolotti-distribution-build.cjs')

it('keeps distribution outputs separate and refuses another channel or modified JavaScript', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-distributions.noindex-'))
  try {
    const outputDirectory = distributionOutputDirectory(root, 'mac-app-store')
    for (const directory of [root, join(outputDirectory, '..')]) {
      await mkdir(join(directory, 'resources/pegolotti'), { recursive: true })
      await writeFile(
        join(directory, 'resources/pegolotti/product.json'),
        '{"name":"Pegolotti ADE"}\n'
      )
    }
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
          },
          ...(target === 'cli'
            ? {
                resources: {
                  'resources/pegolotti/product.json':
                    'b383094fb12537b790d85abbafac70b7f827b068d3a1fbca92a4d0b3e88b0270'
                }
              }
            : {})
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
    const runtimeResource = join(outputDirectory, '../resources/pegolotti/product.json')
    await writeFile(runtimeResource, '{"name":"stale build"}\n')
    expect(() => verifyDistributionBuildProofs(options)).toThrow(/CLI runtime resource differs/)
    await rm(runtimeResource)
    expect(() => verifyDistributionBuildProofs(options)).toThrow(/CLI runtime resource differs/)
    await writeFile(runtimeResource, '{"name":"Pegolotti ADE"}\n')
    await writeFile(join(root, 'resources/pegolotti/product.json'), '{"name":"changed source"}\n')
    expect(() => verifyDistributionBuildProofs(options)).toThrow(/CLI runtime resource differs/)
    await writeFile(join(root, 'resources/pegolotti/product.json'), '{"name":"Pegolotti ADE"}\n')
    const cliProofPath = join(outputDirectory, 'cli/pegolotti-distribution-build.json')
    const cliProof = await readFile(cliProofPath, 'utf8')
    await writeFile(
      cliProofPath,
      JSON.stringify({
        ...JSON.parse(cliProof),
        resources: { '../resources/pegolotti/product.json': 'untrusted' }
      })
    )
    expect(() => verifyDistributionBuildProofs(options)).toThrow(/CLI runtime resources differ/)
    await writeFile(cliProofPath, cliProof)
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

it('refuses Direct JavaScript sealed for another desktop identity', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-direct-identity.noindex-'))
  try {
    await mkdir(join(root, 'resources/pegolotti'), { recursive: true })
    await writeFile(join(root, 'resources/pegolotti/product.json'), '{"name":"Pegolotti ADE"}\n')
    const outputDirectory = distributionOutputDirectory(root, 'direct')
    const sourceCommit = 'release-commit'
    for (const target of ['main', 'preload', 'renderer', 'cli', 'shared']) {
      const directory = join(outputDirectory, target)
      await mkdir(directory, { recursive: true })
      await writeFile(join(directory, 'entry.js'), 'console.log("final")\n')
      writeDistributionBuildProof({
        root,
        directory,
        target,
        sourceCommit,
        channel: 'direct',
        files: ['entry.js']
      })
    }
    const options = { root, outputDirectory, channel: 'direct', sourceCommit }
    expect(() => verifyDistributionBuildProofs(options)).not.toThrow()
    const path = join(outputDirectory, 'main/pegolotti-distribution-build.json')
    const proof = JSON.parse(await readFile(path, 'utf8'))
    await writeFile(path, JSON.stringify({ ...proof, desktopProduct: { name: 'another edition' } }))
    expect(() => verifyDistributionBuildProofs(options)).toThrow()
  } finally {
    await rm(root, { force: true, recursive: true })
  }
})

it('refuses to package Pegolotti from a command run by an agent of the installed app', () => {
  expect(() => assertNotInstalledAppAgent({ PEGOLOTTI_INSTALLED_APP_AGENT: '1' })).toThrow()
  expect(() => assertNotInstalledAppAgent({ PEGOLOTTI_INSTALLED_APP_AGENT: '' })).not.toThrow()
})
