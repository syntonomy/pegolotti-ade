import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { parse } from 'yaml'

const root = resolve(import.meta.dirname, '../../..')

export function releaseIdentity(version) {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
    throw new Error(
      'Pegolotti publication supports stable x.y.z versions only, such as 1.4.266. Prereleases and +metadata are not supported.'
    )
  }
  return { version, tag: `v${version}` }
}

export function releaseArguments(args, { publishing = false } = {}) {
  const { values } = parseArgs({
    args,
    options: {
      dir: { type: 'string' },
      version: { type: 'string' },
      ...(publishing ? { draft: { type: 'boolean', default: false } } : {})
    }
  })
  if (!values.dir || !values.version) {
    throw new Error('Required: --dir <release output> --version <semantic version>')
  }
  return { directory: resolve(values.dir), ...releaseIdentity(values.version), draft: values.draft }
}

export async function releaseProduct() {
  const product = JSON.parse(await readFile(join(root, 'resources/pegolotti/product.json'), 'utf8'))
  if (!/^[\w.-]+\/[\w.-]+$/.test(product.releaseRepository ?? '') || !product.releaseUpdates) {
    throw new Error('Configure Pegolotti releaseUpdates and releaseRepository before publication.')
  }
  return product
}

export async function fileDigests(path) {
  const sha512 = createHash('sha512')
  const sha256 = createHash('sha256')
  let size = 0
  for await (const chunk of createReadStream(path)) {
    size += chunk.length
    sha512.update(chunk)
    sha256.update(chunk)
  }
  return { size, sha512: sha512.digest('base64'), sha256: sha256.digest('hex') }
}

export function assertUpdateRepository(config, repository, label) {
  const [owner, repo] = repository.split('/')
  if (
    config?.provider !== 'github' ||
    config.owner !== owner ||
    config.repo !== repo ||
    config.private === true
  ) {
    throw new Error(`${label}: app-update.yml must use the public GitHub repository ${repository}.`)
  }
}

function artifactName(name) {
  if (typeof name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) {
    throw new Error(`Unsafe or nonlocal updater asset name: ${String(name)}`)
  }
  return name
}

async function regularArtifact(directory, name) {
  const path = join(directory, artifactName(name))
  const info = await lstat(path)
  if (!info.isFile() || info.size === 0) {
    throw new Error(`Expected a nonempty regular release file: ${path}`)
  }
  return { name, path, ...(await fileDigests(path)) }
}

async function manifestArtifacts(directory, name, platform, version) {
  const metadata = await regularArtifact(directory, name)
  const manifest = parse(await readFile(metadata.path, 'utf8'))
  if (manifest?.version !== version || !Array.isArray(manifest.files) || !manifest.files.length) {
    throw new Error(`${name}: missing files or version differs from ${version}.`)
  }
  const names = new Set()
  const files = []
  const assets = [metadata]
  for (const entry of manifest.files) {
    const file = await regularArtifact(directory, entry?.url)
    if (names.has(file.name) || !Number.isSafeInteger(entry.size) || entry.size <= 0) {
      throw new Error(`${name}: duplicate asset or invalid size: ${file.name}`)
    }
    names.add(file.name)
    if (entry.size !== file.size || entry.sha512 !== file.sha512) {
      throw new Error(`${name}: SHA512 or size mismatch for ${file.name}.`)
    }
    const extension = platform === 'mac' ? /\.(?:zip|dmg)$/ : /\.exe$/
    if (!extension.test(file.name)) {
      throw new Error(`${name}: unexpected ${platform} updater payload: ${file.name}`)
    }
    const blockmap = await regularArtifact(directory, `${file.name}.blockmap`)
    const blockmapData = JSON.parse(gunzipSync(await readFile(blockmap.path)).toString('utf8'))
    if (blockmapData?.version !== '2' || !blockmapData.files?.length) {
      throw new Error(`Invalid differential-update blockmap: ${blockmap.name}`)
    }
    files.push(file)
    assets.push(file, blockmap)
  }
  const primary = files.find((file) => file.name === manifest.path)
  if (!primary || primary.sha512 !== manifest.sha512) {
    throw new Error(`${name}: legacy path/SHA512 differs from the files list.`)
  }
  if (
    platform === 'mac' &&
    (!files.some((file) => file.name.endsWith('.zip')) ||
      !files.some((file) => file.name.endsWith('.dmg')))
  ) {
    throw new Error(`${name}: signed ZIP and DMG are both required.`)
  }
  return { name, platform, manifest, files, assets }
}

export async function readReleaseArtifacts({ directory, version }) {
  releaseIdentity(version)
  const manifests = []
  for (const [platform, name] of [
    ['mac', 'latest-mac.yml'],
    ['windows', 'latest.yml']
  ]) {
    try {
      await lstat(join(directory, name))
    } catch (error) {
      if (error.code === 'ENOENT') {
        continue
      }
      throw error
    }
    manifests.push(await manifestArtifacts(directory, name, platform, version))
  }
  if (!manifests.length) {
    throw new Error(
      `No latest-mac.yml or latest.yml in ${directory}. Unsigned pilot installers cannot be published.`
    )
  }
  return { manifests, assets: manifests.flatMap((manifest) => manifest.assets) }
}
