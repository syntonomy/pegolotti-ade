const {
  closeSync,
  existsSync,
  lstatSync,
  openSync,
  readSync,
  readdirSync,
  readFileSync,
  writeFileSync
} = require('node:fs')
const { execFileSync } = require('node:child_process')
const { join, resolve } = require('node:path')
const { verifyMasCodexModelCatalog } = require('./mas-codex-model-catalog.cjs')

const MACHO_MAGICS = new Set([
  0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe, 0xbebafeca
])

function machoFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isSymbolicLink()) {
      throw new Error(`Bundled App Store runtime contains a symbolic link: ${path}`)
    }
    if (entry.isDirectory()) {
      return machoFiles(path)
    }
    if (!entry.isFile() || lstatSync(path).size < 4) {
      return []
    }
    const descriptor = openSync(path, 'r')
    const header = Buffer.alloc(4)
    try {
      readSync(descriptor, header, 0, 4, 0)
    } finally {
      closeSync(descriptor)
    }
    return MACHO_MAGICS.has(header.readUInt32BE()) ? [path] : []
  })
}

function finalizeMasBundledRuntimes(resources, architecture) {
  const arch = { 1: 'x64', 3: 'arm64' }[architecture]
  const identity = process.env.PEGOLOTTI_MAS_APPLICATION_IDENTITY
  if (!arch || !/^[A-Fa-f0-9]{40}$/.test(identity ?? '')) {
    throw new Error('Verified App Store signing identity and a single architecture are required')
  }
  for (const [directory, executables] of Object.entries({
    'codex-runtime': ['bin/codex', 'bin/codex-code-mode-host', 'codex-path/rg'],
    'node-runtime': ['bin/node']
  })) {
    const root = join(resources, directory)
    const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'))
    if (manifest.schemaVersion !== 1 || manifest.platform !== 'darwin' || manifest.arch !== arch) {
      throw new Error(`Wrong App Store runtime manifest: ${directory}`)
    }
    if (directory === 'codex-runtime') {
      verifyMasCodexModelCatalog(root, manifest.version)
    }
    for (const executable of executables) {
      const path = join(root, executable)
      if (!existsSync(path) || !lstatSync(path).isFile() || !(lstatSync(path).mode & 0o111)) {
        throw new Error(`Missing bundled runtime executable: ${directory}/${executable}`)
      }
    }
    for (const path of machoFiles(root)) {
      const slices = execFileSync('/usr/bin/lipo', ['-archs', path], { encoding: 'utf8' })
        .trim()
        .split(/\s+/)
      if (!slices.includes(arch === 'x64' ? 'x86_64' : 'arm64')) {
        throw new Error(`Wrong bundled runtime architecture: ${path}`)
      }
      execFileSync(
        '/usr/bin/codesign',
        [
          '--force',
          '--sign',
          identity,
          '--timestamp',
          '--entitlements',
          resolve(__dirname, '../../../../resources/build/entitlements.mas.inherit.plist'),
          path
        ],
        { stdio: 'inherit' }
      )
      execFileSync('/usr/bin/codesign', ['--verify', '--strict', path], { stdio: 'inherit' })
    }
  }
  writeFileSync(
    join(resources, 'pegolotti-distribution.json'),
    `${JSON.stringify({ channel: 'mac-app-store', architecture: arch, externalUpdates: false })}\n`
  )
}

module.exports = { finalizeMasBundledRuntimes }
