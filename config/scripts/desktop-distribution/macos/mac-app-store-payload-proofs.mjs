import { createRequire } from 'node:module'
import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const require = createRequire(import.meta.url)
const asar = require('@electron/asar')
const { verifyDistributionBuildProofs } = require('../../../pegolotti-distribution-build.cjs')

export function verifyMacAppStorePayloadProofs({ appPath, root, sourceCommit, stagingDirectory }) {
  if (!/^[a-f0-9]{40}$/.test(sourceCommit)) {
    throw new Error('An exact compiled source is required')
  }
  const stage = resolve(stagingDirectory)
  const stat = lstatSync(stage)
  if (!stat.isDirectory() || stat.isSymbolicLink() || readdirSync(stage).length) {
    throw new Error('Payload proofs require a new empty staging directory')
  }
  const archive = join(appPath, 'Contents/Resources/app.asar')
  const targets = ['main', 'preload', 'renderer', 'cli', 'shared']
  const prefixes = targets.map((target) => `out/${target}/`)
  for (const raw of asar.listPackage(archive)) {
    const file = raw.replace(/^\//, '')
    if (
      !prefixes.some((prefix) => file.startsWith(prefix)) &&
      file !== 'resources/pegolotti/product.json'
    ) {
      continue
    }
    if (
      file.includes('\\') ||
      file.startsWith('/') ||
      /^[A-Za-z]:/.test(file) ||
      file.split('/').some((part) => !part || part === '..' || part === '.')
    ) {
      throw new Error('Unsafe application payload path')
    }
    const member = asar.statFile(archive, file, false)
    if (member.files) {
      continue
    }
    if (member.link) {
      throw new Error('Build proofs must be regular archive members')
    }
    const destination = join(stage, file)
    mkdirSync(dirname(destination), { recursive: true, mode: 0o700 })
    writeFileSync(destination, asar.extractFile(archive, file), { flag: 'wx', mode: 0o600 })
  }
  verifyDistributionBuildProofs({
    root,
    channel: 'mac-app-store',
    outputDirectory: join(stage, 'out'),
    sourceCommit
  })
  return {
    sourceCommit,
    distribution: 'mac-app-store',
    targets: Object.fromEntries(
      targets.map((target) => {
        const proof = JSON.parse(
          readFileSync(join(stage, 'out', target, 'pegolotti-distribution-build.json'), 'utf8')
        )
        return [target, Object.keys(proof.files).length]
      })
    ),
    packageVersion: JSON.parse(asar.extractFile(archive, 'package.json')).version
  }
}
