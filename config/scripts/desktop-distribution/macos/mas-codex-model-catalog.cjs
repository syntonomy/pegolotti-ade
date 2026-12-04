const { createHash } = require('node:crypto')
const { existsSync, lstatSync, readFileSync, writeFileSync } = require('node:fs')
const { join, resolve } = require('node:path')
const { gunzipSync } = require('node:zlib')

const CATALOG_FILE = 'pegolotti-model-catalog.json'
const PROVENANCE_FILE = 'pegolotti-model-catalog.provenance.json'
const LICENSE_FILE = 'pegolotti-model-catalog.LICENSE'
const PROJECTION = 'pegolotti-mas-local-tools-v1'
const sourceDirectory = resolve(__dirname, '../../../codex-model-catalogs')
const reviewedSources = {
  '0.173.0': {
    sha256: 'd50b6749506d97e5f334dbabcb666eb1689f423cf3e88cfabdcf3c536b873068',
    licenseSha256: 'd17f227e4df5da1600391338865ce0f3055211760a36688f816941d58232d8dc'
  }
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const jsonBytes = (value) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`)

function regularFile(path) {
  const file = lstatSync(path)
  if (!file.isFile() || file.isSymbolicLink()) {
    throw new Error('The MAS Codex model catalog requires regular files')
  }
  return readFileSync(path)
}

function createMasCodexModelCatalog(codexVersion) {
  const source = reviewedSources[codexVersion]
  if (!source) {
    throw new Error(`No reviewed MAS Codex model catalog exists for ${codexVersion}`)
  }
  const upstream = gunzipSync(
    regularFile(join(sourceDirectory, `rust-v${codexVersion}.models.json.gz`)),
    { maxOutputLength: 2 * 1024 * 1024 }
  )
  const license = regularFile(join(sourceDirectory, 'LICENSE'))
  if (sha256(upstream) !== source.sha256 || sha256(license) !== source.licenseSha256) {
    throw new Error('The reviewed upstream Codex model catalog or license has changed')
  }
  const catalog = JSON.parse(upstream.toString('utf8'))
  if (
    !Array.isArray(catalog.models) ||
    !catalog.models.length ||
    catalog.models.some((model) => !model || typeof model.slug !== 'string' || !model.slug)
  ) {
    throw new Error('The reviewed Codex model catalog has no valid model inventory')
  }
  const projected = jsonBytes({
    ...catalog,
    models: catalog.models.map((model) => ({
      ...model,
      ...(codexVersion === '0.173.0' && model.slug.startsWith('gpt-6.2-')
        ? { use_responses_lite: false }
        : {}),
      apply_patch_tool_type: null,
      tool_mode: 'direct'
    }))
  })
  const tagRoot = `https://raw.githubusercontent.com/openai/codex/rust-v${codexVersion}`
  const provenance = {
    schemaVersion: 1,
    distribution: 'mac-app-store',
    codexVersion,
    projection: PROJECTION,
    source: {
      url: `${tagRoot}/codex-rs/models-manager/models.json`,
      sha256: source.sha256
    },
    catalog: { file: CATALOG_FILE, sha256: sha256(projected), modelCount: catalog.models.length },
    license: { file: LICENSE_FILE, url: `${tagRoot}/LICENSE`, sha256: source.licenseSha256 }
  }
  return { projected, license, provenance }
}

function writeMasCodexModelCatalog(directory, codexVersion) {
  if (lstatSync(directory).isSymbolicLink() || !lstatSync(directory).isDirectory()) {
    throw new Error('The MAS Codex model catalog requires a cloned runtime directory')
  }
  if (existsSync(join(directory, '.install-complete.json'))) {
    throw new Error('Refusing to modify the upstream Codex runtime cache')
  }
  const { projected, license, provenance } = createMasCodexModelCatalog(codexVersion)
  for (const [file, bytes] of [
    [CATALOG_FILE, projected],
    [LICENSE_FILE, license],
    [PROVENANCE_FILE, jsonBytes(provenance)]
  ]) {
    writeFileSync(join(directory, file), bytes, { flag: 'wx' })
  }
  return provenance
}

function verifyMasCodexModelCatalog(directory, codexVersion) {
  const expected = createMasCodexModelCatalog(codexVersion)
  for (const [file, bytes] of [
    [CATALOG_FILE, expected.projected],
    [LICENSE_FILE, expected.license],
    [PROVENANCE_FILE, jsonBytes(expected.provenance)]
  ]) {
    if (!regularFile(join(directory, file)).equals(bytes)) {
      throw new Error('The packaged MAS Codex model catalog does not match its reviewed source')
    }
  }
  return expected.provenance
}

module.exports = {
  createMasCodexModelCatalog,
  writeMasCodexModelCatalog,
  verifyMasCodexModelCatalog
}
