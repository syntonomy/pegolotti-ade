import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFile, lstat, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { constants } from 'node:fs'
import { isDirectInvocation } from '../../tool-invocation/script-entry-detection.mjs'

const { distributionOutputDirectory, verifyDistributionBuildProofs } = createRequire(
  import.meta.url
)('../../../pegolotti-distribution-build.cjs')
const { PE_MACHINE, readPeMachine } = createRequire(import.meta.url)(
  '../../native-build/windows/windows-pe-machine.cjs'
)
const repository = fileURLToPath(new URL('../../../../', import.meta.url))
const channel = 'microsoft-store'
const ownerName = '.pegolotti-store-preview-owner.json'
const resourceDirectory = 'resources/plugins'
const productFile = 'resources/pegolotti/product.json'
const nativePackageSource = 'native/windows-security'
const nativePackageDirectory = 'node_modules/@orca/windows-security'
const nativeBinary = 'build/Release/orca_windows_security.node'
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'))

async function resourceInventory(root, directory = resourceDirectory) {
  const directoryEntry = await lstat(join(root, directory))
  assert(
    directoryEntry.isDirectory() && !directoryEntry.isSymbolicLink(),
    'Preview resource directories must not be links'
  )
  const files = {}
  for (const entry of (await readdir(join(root, directory), { withFileTypes: true })).sort((a, b) =>
    a.name.localeCompare(b.name)
  )) {
    assert(!entry.name.includes('\\'), 'Preview resources require portable paths')
    const file = `${directory}/${entry.name}`
    if (entry.isDirectory()) {
      Object.assign(files, await resourceInventory(root, file))
    } else {
      assert(entry.isFile(), `Preview resources must be regular files: ${file}`)
      files[file] = hash(await readFile(join(root, file)))
    }
  }
  return files
}

async function previewInputs({
  root = repository,
  outputDirectory = distributionOutputDirectory(root, channel),
  sourceCommit,
  architecture = process.arch
} = {}) {
  root = await realpath(root)
  outputDirectory = await realpath(outputDirectory)
  assert.equal(outputDirectory, distributionOutputDirectory(root, channel))
  verifyDistributionBuildProofs({ root, outputDirectory, channel, sourceCommit })
  const packageRoot = await realpath(dirname(outputDirectory))
  assert(['x64', 'arm64'].includes(architecture), 'Unsupported preview native architecture')
  const sourceDirectory = join(root, nativePackageSource)
  const licenseFiles = (await readdir(sourceDirectory)).filter((file) =>
    /^(?:licen[cs]e|copying|notice)(?:[.-].*)?$/i.test(file)
  )
  const nativeSources = {}
  const nativeFiles = {}
  for (const file of ['package.json', 'index.js', nativeBinary, ...licenseFiles]) {
    const source = join(sourceDirectory, file)
    const entry = await lstat(source)
    assert(
      entry.isFile() && !entry.isSymbolicLink(),
      'Preview native sources must be regular files'
    )
    assert.equal(
      await realpath(source),
      source,
      'Preview native sources must stay inside the checkout'
    )
    const target = `${nativePackageDirectory}/${file}`
    nativeSources[target] = source
    nativeFiles[target] = hash(await readFile(source))
  }
  assert.equal(
    readPeMachine(join(sourceDirectory, nativeBinary)),
    PE_MACHINE[architecture],
    'Preview native source architecture differs'
  )
  const [sourcePackage, product, mainProof] = await Promise.all([
    readJson(join(root, 'package.json')),
    readJson(join(root, productFile)),
    readJson(join(outputDirectory, 'main/pegolotti-distribution-build.json'))
  ])
  assert(/^\d+\.\d+\.\d+$/.test(sourcePackage.version))
  assert(typeof product.packageName === 'string' && typeof product.name === 'string')
  const packageText = `${JSON.stringify(
    {
      name: product.packageName,
      productName: product.name,
      version: sourcePackage.version,
      private: true,
      main: 'out/main/index.js',
      pegolottiDistribution: channel
    },
    null,
    2
  )}\n`
  const files = {
    [productFile]: hash(await readFile(join(root, productFile))),
    ...(await resourceInventory(root))
  }
  return {
    root,
    outputDirectory,
    packageRoot,
    packageText,
    files,
    nativeSources,
    nativePackageDirectory,
    nativeFiles,
    architecture,
    sourceCommit: mainProof.sourceCommit,
    version: sourcePackage.version,
    mainEntry: join(outputDirectory, 'main/index.js'),
    ownerPath: join(packageRoot, ownerName),
    packageSha256: hash(packageText)
  }
}

export async function verifyPublicationPreview(options) {
  const inputs = await previewInputs(options)
  const owner = await readJson(inputs.ownerPath)
  assert.equal(owner.schemaVersion, 1)
  assert.equal(owner.kind, 'pegolotti-store-publication-preview')
  for (const key of [
    'root',
    'packageRoot',
    'sourceCommit',
    'version',
    'mainEntry',
    'packageSha256',
    'architecture',
    'nativePackageDirectory'
  ]) {
    assert.equal(owner[key], inputs[key], `The preview ownership differs: ${key}`)
  }
  assert.equal(owner.channel, channel)
  assert.equal(await readFile(join(inputs.packageRoot, 'package.json'), 'utf8'), inputs.packageText)
  assert.deepEqual(owner.resourceFiles, inputs.files, 'The preview source resources changed')
  assert.deepEqual(owner.nativeFiles, inputs.nativeFiles, 'The preview source native files changed')
  const actual = {
    [productFile]: hash(await readFile(join(inputs.packageRoot, productFile))),
    ...(await resourceInventory(inputs.packageRoot))
  }
  assert.deepEqual(actual, inputs.files, 'The preview runtime resources changed')
  assert.equal(
    await realpath(join(inputs.packageRoot, nativePackageDirectory)),
    join(inputs.packageRoot, nativePackageDirectory),
    'Preview native package escaped its owner'
  )
  assert.deepEqual(
    await resourceInventory(inputs.packageRoot, nativePackageDirectory),
    inputs.nativeFiles,
    'The preview runtime native files changed'
  )
  for (const [file, digest] of Object.entries(inputs.nativeFiles)) {
    const nativePath = join(inputs.packageRoot, file)
    const entry = await lstat(nativePath)
    assert(entry.isFile() && !entry.isSymbolicLink(), 'Preview native files must be regular files')
    assert.equal(await realpath(nativePath), nativePath, 'Preview native path escaped its owner')
    assert.equal(
      hash(await readFile(nativePath)),
      digest,
      'The preview runtime native files changed'
    )
    if (file.endsWith('.node')) {
      assert.equal(
        readPeMachine(nativePath),
        PE_MACHINE[inputs.architecture],
        'The preview runtime native architecture differs'
      )
    }
  }
  assert.equal(
    await realpath(inputs.mainEntry),
    await realpath(join(inputs.packageRoot, 'out/main/index.js'))
  )
  return {
    packageRoot: inputs.packageRoot,
    mainEntry: inputs.mainEntry,
    ownerPath: inputs.ownerPath,
    sourceCommit: inputs.sourceCommit,
    version: inputs.version,
    resourceFiles: inputs.files,
    nativeFiles: inputs.nativeFiles,
    nativePackageDirectory,
    architecture: inputs.architecture,
    packageSha256: inputs.packageSha256
  }
}

export async function preparePublicationPreview(options) {
  const inputs = await previewInputs(options)
  const entries = await readdir(inputs.packageRoot)
  if (entries.includes(ownerName)) {
    return verifyPublicationPreview(options)
  }
  assert(
    entries.every((entry) => ['out', 'resources'].includes(entry)),
    'Refusing an unowned preview package root'
  )
  for (const directory of ['resources', 'resources/pegolotti']) {
    const entry = await lstat(join(inputs.packageRoot, directory))
    assert(
      entry.isDirectory() && !entry.isSymbolicLink(),
      'Refusing a linked preview resource root'
    )
  }
  assert.deepEqual(await readdir(join(inputs.packageRoot, 'resources')), ['pegolotti'])
  assert.deepEqual(await readdir(join(inputs.packageRoot, 'resources/pegolotti')), ['product.json'])
  const owner = {
    schemaVersion: 1,
    kind: 'pegolotti-store-publication-preview',
    channel,
    root: inputs.root,
    packageRoot: inputs.packageRoot,
    sourceCommit: inputs.sourceCommit,
    version: inputs.version,
    mainEntry: inputs.mainEntry,
    packageSha256: inputs.packageSha256,
    resourceFiles: inputs.files,
    nativeFiles: inputs.nativeFiles,
    nativePackageDirectory,
    architecture: inputs.architecture,
    cleanupScope: ['package.json', ownerName, resourceDirectory, nativePackageDirectory],
    note: 'Development preview only. No AppX identity, Store installation or final-package qualification.'
  }
  await writeFile(inputs.ownerPath, `${JSON.stringify(owner, null, 2)}\n`, {
    flag: 'wx',
    mode: 0o600
  })
  for (const [file, source] of Object.entries(inputs.nativeSources)) {
    const destination = join(inputs.packageRoot, file)
    await mkdir(dirname(destination), { recursive: true, mode: 0o700 })
    assert.equal(
      await realpath(dirname(destination)),
      dirname(destination),
      'Preview native destination escaped its owner'
    )
    await copyFile(source, destination, constants.COPYFILE_EXCL)
  }
  for (const file of Object.keys(inputs.files).filter((file) =>
    file.startsWith(`${resourceDirectory}/`)
  )) {
    const destination = join(inputs.packageRoot, file)
    await mkdir(dirname(destination), { recursive: true, mode: 0o700 })
    await copyFile(join(inputs.root, file), destination)
  }
  await writeFile(join(inputs.packageRoot, 'package.json'), inputs.packageText, {
    flag: 'wx',
    mode: 0o600
  })
  return verifyPublicationPreview(options)
}

if (isDirectInvocation(import.meta.url, process.argv[1])) {
  try {
    assert.equal(process.argv.length, 2, 'The Store preview preparation accepts no overrides')
    assert.equal(process.env.PEGOLOTTI_DISTRIBUTION, channel)
    const report = await preparePublicationPreview()
    console.log(
      JSON.stringify({
        ...report,
        ownerPath: relative(repository, report.ownerPath).split(sep).join('/'),
        resourceFileCount: Object.keys(report.resourceFiles).length,
        resourceFiles: undefined
      })
    )
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
