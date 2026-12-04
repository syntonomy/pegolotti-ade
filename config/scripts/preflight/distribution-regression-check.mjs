import { access, mkdir, mkdtemp, readFile, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { runProcess } from '@orca/process-host'
import { resolveOxlintInvocation } from '../tool-invocation/oxlint-cli-invocation.mjs'
import { localRepositoryWorktrees } from '../worktree-storage/local-repository-worktrees.mjs'

const ROOT = resolve(import.meta.dirname, '../../..')
const SCRIPT = import.meta.filename
const CHECKS = [
  'sync-fs',
  'blocking-helper',
  'blocking-api',
  'react-compiler',
  'host-list',
  'focus-read',
  'recurring-timer',
  'direct-link',
  'runtime-electron',
  'dead-classes'
]

async function run(program, args, cwd, env = process.env, onStderr) {
  const result = await runProcess({
    program,
    args,
    cwd,
    env,
    timeoutMs: null,
    maxOutputBytes: 32 * 1024 * 1024,
    onStderr
  })
  if (result.timedOut || result.signal || result.outputTruncated || ![0, 1].includes(result.code)) {
    throw new Error(`${program} did not complete: ${result.stderr}`)
  }
  return result
}

async function git(root, args, env) {
  const result = await run('git', args, root, env)
  if (result.code !== 0) {
    throw new Error(`Git failed: ${result.stderr}`)
  }
  return result.stdout.trim()
}

function counts(snapshot) {
  if (
    snapshot?.schemaVersion !== 1 ||
    !Array.isArray(snapshot.checks) ||
    [...snapshot.checks].sort().join('\0') !== [...CHECKS].sort().join('\0') ||
    !Array.isArray(snapshot.observations)
  ) {
    throw new Error('Unrecognised regression snapshot')
  }
  const values = new Map()
  for (const observation of snapshot.observations) {
    const { check, file, rule, count } = observation
    if (
      !CHECKS.includes(check) ||
      typeof file !== 'string' ||
      isAbsolute(file) ||
      file.includes('\\') ||
      file.split('/').some((part) => !part || part === '..' || part === '.') ||
      typeof rule !== 'string' ||
      !rule ||
      !Number.isSafeInteger(count) ||
      count < 1
    ) {
      throw new Error('Unrecognised regression observation')
    }
    const key = JSON.stringify([check, file, rule])
    values.set(key, (values.get(key) ?? 0) + count)
  }
  return values
}

export function distributionRegressions(base, candidate, renamedSources = new Map()) {
  const before = counts(base)
  const after = counts(candidate)
  const beforeFiles = new Set(base.observations.map(({ file }) => file))
  const afterFiles = new Set(candidate.observations.map(({ file }) => file))
  return [...after]
    .flatMap(([key, count]) => {
      const [check, file, rule] = JSON.parse(key)
      const source = renamedSources.get(file)
      const baselineFile =
        source && !beforeFiles.has(file) && !afterFiles.has(source) ? source : file
      const allowed = before.get(JSON.stringify([check, baselineFile, rule])) ?? 0
      return count > allowed ? [{ check, file, rule, before: allowed, after: count }] : []
    })
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
}

async function collect(root) {
  const snapshot = { schemaVersion: 1, checks: [], observations: [] }
  const add = (check, file, rule, count = 1) => {
    if (!Number.isSafeInteger(count) || count < 0) {
      throw new Error(`Unrecognised ${check} count`)
    }
    if (count > 0) {
      snapshot.observations.push({ check, file, rule, count })
    }
  }
  const addCounts = (check, rule, entries) => {
    if (!(entries instanceof Map)) {
      throw new Error(`Unrecognised ${check} collector`)
    }
    for (const [file, count] of entries) {
      if (!Number.isSafeInteger(count)) {
        throw new Error(`Unrecognised ${check} count`)
      }
      add(check, file, rule, count)
    }
  }
  const done = (check) => {
    snapshot.checks.push(check)
    console.error(`${check}: collected ${root === ROOT ? 'candidate' : 'base'}`)
  }
  console.error(`Collecting ${root === ROOT ? 'candidate' : 'base'} event-loop graph`)
  const { readEventLoopSources } =
    await import('../static-analysis/process-boundaries/main-blocking-import-graph.mjs')
  const sources = await readEventLoopSources(root, ['src/main', 'src/shared', 'src/preload'])
  if (!(sources instanceof Map) || sources.size === 0) {
    throw new Error('Empty or unrecognised event-loop graph')
  }
  const { countSyncFsCalls } =
    await import('../static-analysis/ratchets/runtime-lifecycle/check-main-sync-fs-ratchet.mjs')
  for (const [file, source] of sources) {
    if (!file.startsWith('src/preload/')) {
      add('sync-fs', file, 'sync-fs', countSyncFsCalls(file, source))
    }
  }
  done('sync-fs')
  const { collectDirectBlockingSites } =
    await import('../static-analysis/ratchets/runtime-lifecycle/check-main-blocking-helper-ratchet.mjs')
  const { collectBlockingHelperUses } =
    await import('../static-analysis/process-boundaries/main-blocking-helper-propagation.mjs')
  for (const [file, value] of collectBlockingHelperUses(
    sources,
    collectDirectBlockingSites(sources),
    { depth: 2 }
  ).uses) {
    if (!Number.isSafeInteger(value?.count)) {
      throw new Error('Unrecognised blocking-helper count')
    }
    add('blocking-helper', file, 'blocking-helper', value.count)
  }
  done('blocking-helper')
  const { countBlockingApis } =
    await import('../static-analysis/ratchets/runtime-lifecycle/check-main-blocking-api-ratchet.mjs')
  for (const [rule, entries] of countBlockingApis(sources)) {
    addCounts('blocking-api', rule, entries)
  }
  done('blocking-api')
  const { scanRenderer } =
    await import('../static-analysis/ratchets/react-compiler/check-react-compiler-compat-ratchet.mjs')
  const renderer = await scanRenderer(root)
  if (!(renderer.uncompiled instanceof Set)) {
    throw new Error('Unrecognised compiler exemptions')
  }
  for (const file of renderer.uncompiled) {
    add('react-compiler', file, 'uncompiled-exemption')
  }
  for (const [file, details] of renderer.diagnostics) {
    for (const detail of details) {
      if (typeof detail.message !== 'string') {
        throw new Error('Unrecognised compiler diagnostic')
      }
      add('react-compiler', file, `bailout:${detail.message}`)
    }
  }
  for (const [key, details] of renderer.hazards) {
    const boundary = key.indexOf('#')
    if (boundary === -1 || !Array.isArray(details)) {
      throw new Error('Unrecognised compiler hazard')
    }
    add('react-compiler', key.slice(0, boundary), key.slice(boundary + 1), details.length)
  }
  for (const file of renderer.staleUncompiled) {
    add('react-compiler', file, 'stale-uncompiled')
  }
  done('react-compiler')
  const { collectHostListRenderCounts } =
    await import('../static-analysis/ratchets/renderer-state/check-host-list-render-ratchet.mjs')
  addCounts('host-list', 'unbounded-host-list', collectHostListRenderCounts(root))
  done('host-list')
  const { collectCurrentCounts } =
    await import('../static-analysis/ratchets/renderer-state/check-focus-read-ratchet.mjs')
  const focus = collectCurrentCounts(root)
  addCounts('focus-read', 'focus-read', focus.counts)
  for (const file of focus.forbidden) {
    add('focus-read', file, 'forbidden-helper')
  }
  for (const file of focus.aliased) {
    add('focus-read', file, 'routing-alias')
  }
  done('focus-read')
  const { collectRecurringTimerCounts } =
    await import('../static-analysis/ratchets/runtime-lifecycle/check-recurring-timer-ratchet.mjs')
  addCounts('recurring-timer', 'fixed-interval', collectRecurringTimerCounts(root))
  done('recurring-timer')
  const { collectDirectLinkOpenCounts } =
    await import('../static-analysis/ratchets/renderer-state/check-direct-link-open-ratchet.mjs')
  addCounts('direct-link', 'system-browser-open', collectDirectLinkOpenCounts(root))
  done('direct-link')
  const { defaultEntryPoints, collectElectronImporters } =
    await import('../static-analysis/process-boundaries/check-runtime-electron-ratchet.mjs')
  for (const file of await collectElectronImporters(defaultEntryPoints(root), { root })) {
    add('runtime-electron', file, 'electron-import')
  }
  done('runtime-electron')
  const invocation = resolveOxlintInvocation(ROOT)
  const lint = await run(
    invocation.command,
    [
      ...invocation.prefixArgs,
      '--config',
      join(ROOT, 'config/oxlint-dead-classes.json'),
      '--format',
      'json',
      'src/renderer'
    ],
    root
  )
  const output = JSON.parse(lint.stdout)
  if (!Array.isArray(output.diagnostics) || (lint.code !== 0 && output.diagnostics.length === 0)) {
    throw new Error('Unrecognised dead-class output')
  }
  for (const diagnostic of output.diagnostics) {
    if (
      diagnostic.code !== 'shadcn(no-unknown-classes)' ||
      typeof diagnostic.message !== 'string' ||
      typeof diagnostic.filename !== 'string'
    ) {
      throw new Error('Unrecognised dead-class diagnostic')
    }
    const file = isAbsolute(diagnostic.filename)
      ? relative(root, diagnostic.filename)
      : diagnostic.filename
    add('dead-classes', file.split(sep).join('/'), `${diagnostic.code}:${diagnostic.message}`)
  }
  done('dead-classes')
  counts(snapshot)
  return snapshot
}

async function compare(baseRef) {
  if (!baseRef || baseRef.startsWith('-')) {
    throw new Error('Pass --base=<commit or ref>')
  }
  const baseCommit = await git(ROOT, ['rev-parse', '--verify', `${baseRef}^{commit}`])
  if (!/^[a-f0-9]{40}$/.test(baseCommit)) {
    throw new Error('Unrecognised base commit')
  }
  const parent = join(ROOT, '.build/pegolotti-validation.noindex')
  await mkdir(parent, { recursive: true })
  const scratch = await mkdtemp(join(parent, 'quality-base-'))
  const checkout = join(scratch, 'checkout')
  const index = join(scratch, 'candidate.index')
  const hooks = join(scratch, 'hooks')
  const gitOptions = ['-c', `core.hooksPath=${hooks}`]
  const env = { ...process.env }
  delete env.GIT_INDEX_FILE
  const links = []
  try {
    await mkdir(hooks)
    await git(ROOT, [...gitOptions, 'worktree', 'add', '--detach', checkout, baseCommit], env)
    for (const directory of ['node_modules', 'mobile/node_modules']) {
      const source = join(ROOT, directory)
      if (
        await access(source)
          .then(() => true)
          .catch(() => false)
      ) {
        const destination = join(checkout, directory)
        await symlink(source, destination, process.platform === 'win32' ? 'junction' : 'dir')
        links.push(destination)
      }
    }
    const candidateEnv = { ...env, GIT_INDEX_FILE: index }
    await git(ROOT, [...gitOptions, 'read-tree', 'HEAD'], candidateEnv)
    await git(
      ROOT,
      [...gitOptions, 'add', '-A', '--', 'src', 'config', 'tests', 'mobile/src', 'mobile/scripts'],
      candidateEnv
    )
    const renameFields = (
      await git(
        ROOT,
        [
          ...gitOptions,
          'diff',
          '--cached',
          '--find-renames',
          '--name-status',
          '-z',
          '--diff-filter=R',
          baseCommit,
          '--'
        ],
        candidateEnv
      )
    )
      .split('\0')
      .filter(Boolean)
    const renamedSources = new Map()
    for (let index = 0; index < renameFields.length; index += 3) {
      const [status, source, destination] = renameFields.slice(index, index + 3)
      if (!/^R\d{1,3}$/.test(status) || !source || !destination) {
        throw new Error('Unrecognised Git rename')
      }
      renamedSources.set(destination, source)
    }
    const snapshots = []
    for (const { root, environment, name } of [
      { root: checkout, environment: env, name: 'base' },
      { root: ROOT, environment: candidateEnv, name: 'candidate' }
    ]) {
      const output = join(scratch, `${name}.json`)
      const result = await run(
        process.execPath,
        [SCRIPT, `--collect-root=${root}`, `--output=${output}`],
        ROOT,
        environment,
        (chunk) => process.stderr.write(chunk)
      )
      process.stdout.write(result.stdout)
      if (result.code !== 0) {
        throw new Error(`Collector failed: ${result.stderr}`)
      }
      snapshots.push(JSON.parse(await readFile(output, 'utf8')))
    }
    const regressions = distributionRegressions(snapshots[0], snapshots[1], renamedSources)
    for (const value of regressions) {
      console.error(`${value.check} ${value.file} ${value.rule}: ${value.before} -> ${value.after}`)
    }
    console.log(
      `Distribution regressions: ${regressions.length}; existing observations: ${counts(snapshots[0]).size}; base: ${baseCommit}`
    )
    return regressions.length > 0 ? 1 : 0
  } finally {
    for (const link of links.toReversed()) {
      await unlink(link)
    }
    const { worktrees } = await localRepositoryWorktrees(ROOT)
    if (worktrees.some((directory) => resolve(directory) === checkout)) {
      await git(ROOT, ['worktree', 'remove', '--force', checkout], env)
    }
    await rm(scratch, { recursive: true, force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const args = process.argv.slice(2)
    const collectorRoot = args.find((arg) => arg.startsWith('--collect-root='))?.slice(15)
    if (collectorRoot) {
      const output = args.find((arg) => arg.startsWith('--output='))?.slice(9)
      if (args.length !== 2 || !output || !isAbsolute(collectorRoot) || !isAbsolute(output)) {
        throw new Error('Invalid collector invocation')
      }
      await writeFile(output, JSON.stringify(await collect(collectorRoot)))
    } else {
      if (args.length !== 1 || !args[0].startsWith('--base=')) {
        throw new Error('Pass --base=<commit or ref>')
      }
      process.exitCode = await compare(args[0].slice(7))
    }
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
