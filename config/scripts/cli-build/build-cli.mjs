import { availableParallelism } from 'node:os'
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runProcess, runProcessSync } from '@orca/process-host'
import { describeProcessFailure } from '../tool-invocation/process-failure-message.mjs'
import { isDirectInvocation } from '../tool-invocation/script-entry-detection.mjs'
import { supportsTsrs } from '../typecheck/project-execution/tsrs-typecheck-compiler.mjs'
import {
  resolveProjectCompiler,
  resolveTypecheckBunExecutable,
  runTypecheckProjects,
  selectTypecheckCompiler
} from '../typecheck/project-execution/run-typecheck-projects-in-parallel.mjs'

const {
  resolveDistributionChannel,
  resolveDistributionDesktopProduct,
  distributionOutputDirectory,
  prepareDistributionCliResources,
  javascriptOutputFiles,
  writeDistributionBuildProof
} = createRequire(import.meta.url)('../../pegolotti-distribution-build.cjs')

const ROOT = fileURLToPath(new URL('../../..', import.meta.url))
const CONFIG = 'config/tsconfig.build.cli.json'

function stampDistributionCliPolicy(root, outDir) {
  const commit = runProcessSync({
    program: 'git',
    args: ['-C', root, 'rev-parse', 'HEAD'],
    timeoutMs: 2000,
    maxOutputBytes: 4096
  })
  const sourceCommit = commit.stdout.trim()
  if (commit.code !== 0 || !/^[a-f0-9]{40}$/.test(sourceCommit)) {
    throw new Error('CLI emission requires its source commit identity')
  }
  const channel = resolveDistributionChannel()
  const path = resolve(root, outDir, 'shared/distribution/distribution-policy.js')
  const source = readFileSync(path, 'utf8')
  if (!source.includes('PEGOLOTTI_DISTRIBUTION')) {
    throw new Error('CLI emission is missing its distribution policy')
  }
  writeFileSync(path, source.replaceAll('PEGOLOTTI_DISTRIBUTION', JSON.stringify(channel)))
  const productPath = resolve(root, outDir, 'shared/distribution/desktop-product.js')
  const productSource = readFileSync(productPath, 'utf8')
  if (!productSource.includes('PEGOLOTTI_DESKTOP_PRODUCT')) {
    throw new Error('CLI emission is missing its desktop identity')
  }
  writeFileSync(
    productPath,
    productSource.replaceAll(
      'PEGOLOTTI_DESKTOP_PRODUCT',
      JSON.stringify(resolveDistributionDesktopProduct({ root, channel }))
    )
  )
  prepareDistributionCliResources({ root, outputDirectory: resolve(root, outDir) })
  for (const target of ['cli', 'shared']) {
    const directory = resolve(root, outDir, target)
    writeDistributionBuildProof({
      root,
      directory,
      target,
      sourceCommit,
      channel,
      files: javascriptOutputFiles(directory)
    })
  }
}

export async function buildCli({
  root = ROOT,
  outDir = distributionOutputDirectory(root),
  check = runTypecheckProjects,
  execute = runProcess,
  compiler = process.env.ORCA_CLI_BUILD_COMPILER ?? 'bun',
  resolveBunExecutable = resolveTypecheckBunExecutable
} = {}) {
  if (compiler !== 'bun' && compiler !== 'tsrs') {
    throw new Error(`Invalid ORCA_CLI_BUILD_COMPILER: ${compiler}`)
  }
  const emitArguments = [
    '-p',
    CONFIG,
    '--outDir',
    outDir,
    '--composite',
    'false',
    '--incremental',
    'false'
  ]
  if (compiler === 'tsrs') {
    const manifest = createRequire(join(root, 'package.json')).resolve('tsrs/package.json')
    const result = await execute({
      program: process.execPath,
      args: [join(dirname(manifest), 'bin', 'tsrs'), ...emitArguments, '--noEmitOnError'],
      cwd: root,
      stdio: 'inherit',
      timeoutMs: null
    })
    if (result.code !== 0) {
      throw new Error(`CLI compilation failed: ${describeProcessFailure(result)}`)
    }
    stampDistributionCliPolicy(root, outDir)
    return
  }
  const selection = selectTypecheckCompiler('bun', {
    root,
    resolveBunExecutable,
    fallbackHint: supportsTsrs() ? 'set ORCA_CLI_BUILD_COMPILER=tsrs' : null
  })
  const failures = await check({
    ...selection,
    root,
    projects: [{ config: CONFIG, heapGib: 2 }],
    bunThreads: availableParallelism()
  })
  if (failures.length > 0) {
    throw failures[0]
  }

  // Bun has checked this exact project; retain TypeScript's emitter without checking it twice.
  const result = await execute({
    program: process.execPath,
    args: [resolveProjectCompiler(CONFIG, root), ...emitArguments, '--noCheck'],
    cwd: root,
    stdio: 'inherit',
    timeoutMs: null
  })
  if (result.code !== 0) {
    throw new Error(`CLI emission failed: ${describeProcessFailure(result)}`)
  }
  stampDistributionCliPolicy(root, outDir)
}

if (isDirectInvocation(import.meta.url, process.argv[1])) {
  try {
    await buildCli()
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
