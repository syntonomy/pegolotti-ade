import { mkdir, copyFile, writeFile, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { runProcess } from '@orca/process-host'

const repository = resolve(import.meta.dirname, '../../..')
const [commit] = process.argv.slice(2)
if (process.argv.length !== 3 || !/^[a-f0-9]{40}$/.test(commit ?? '')) {
  throw new Error('Pass one full source commit; this prepares files only')
}
if (process.platform === 'win32') {
  throw new Error('Prepare this POSIX Docker context on Linux, macOS or WSL')
}
async function git(args, cwd = repository, input) {
  const result = await runProcess({
    program: 'git',
    args: ['-c', 'core.hooksPath=/dev/null', ...args],
    cwd,
    input,
    timeoutMs: 30_000,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_SYSTEM: '/dev/null'
    },
    maxOutputBytes: 16_777_216,
    killOnOutputLimit: true
  })
  if (result.code !== 0 || result.outputTruncated || result.timedOut) {
    throw new Error('Source export failed')
  }
  return result.stdout.trim()
}
if (
  (await git(['rev-parse', 'HEAD'])) !== commit ||
  (await git(['status', '--porcelain', '--untracked-files=all'])) !== ''
) {
  throw new Error('Only the exact clean checkout can prepare a context')
}
const tree = await git(['rev-parse', `${commit}^{tree}`])
const entries = (await git(['ls-tree', '-r', '-t', '-z', commit])).split('\0').filter(Boolean)
const attributes = (
  await git(
    ['check-attr', '--cached', '-z', '--stdin', 'export-ignore', 'export-subst'],
    repository,
    `${entries.map((entry) => entry.slice(entry.indexOf('\t') + 1)).join('\0')}\0`
  )
)
  .split('\0')
  .filter(Boolean)
if (
  attributes.length % 3 !== 0 ||
  attributes.some((value, index) => index % 3 === 2 && !['unspecified', 'unset'].includes(value))
) {
  throw new Error('Exact source export refuses active export-ignore or export-subst attributes')
}
const contexts = join(repository, '.build', 'pegolotti-review-host.noindex')
await mkdir(contexts, { recursive: true, mode: 0o700 })
const context = join(contexts, `context-${commit.slice(0, 12)}.noindex`)
await mkdir(context, { mode: 0o700 })
const source = join(context, 'source')
await mkdir(source, { mode: 0o700 })
const archive = join(context, 'source.tar')
await git(['archive', '--format=tar', `--output=${archive}`, commit])
const extracted = await runProcess({
  program: 'tar',
  args: ['-xf', archive, '-C', source],
  timeoutMs: 120_000
})
if (extracted.code !== 0) {
  throw new Error('Source archive extraction failed')
}
await rm(archive)
// Current-tree objects plus the original commit preserve build provenance without copying Git config/history.
await git(['init', '--quiet', '--template='], source)
const objects = entries.map((entry) => {
  const match = /^[0-7]{6} (?:blob|tree) ([a-f0-9]{40,64})\t/.exec(entry)
  if (!match) {
    throw new Error('Unsupported tracked object in source export')
  }
  return match[1]
})
await git(
  ['pack-objects', join(source, '.git/objects/pack/pack')],
  repository,
  `${[...new Set([commit, tree, ...objects])].join('\n')}\n`
)
await git(['update-ref', 'refs/heads/source', commit], source)
await git(['symbolic-ref', 'HEAD', 'refs/heads/source'], source)
await git(['read-tree', commit], source)
if (
  (await git(['rev-parse', 'HEAD^{tree}'], source)) !== tree ||
  (await git(['status', '--porcelain', '--untracked-files=all'], source)) !== ''
) {
  throw new Error('Exported source identity did not match')
}
for (const file of ['Dockerfile', 'entrypoint.mjs']) {
  await copyFile(join(import.meta.dirname, file), join(context, file))
}
await writeFile(
  join(context, 'source-provenance.private.json'),
  JSON.stringify(
    {
      sourceCommit: commit,
      sourceTree: tree,
      sourceMode: 'git-archive',
      trackedTreeMatches: true,
      untrackedFilesIncluded: false,
      gitConfigCopied: false,
      gitHistoryCopied: false,
      imageBuilt: false,
      containerLaunched: false
    },
    null,
    2
  ),
  { mode: 0o600 }
)
process.stdout.write(
  `${JSON.stringify({
    context,
    sourceCommit: commit,
    sourceTree: tree,
    baseDockerfile: join(source, 'config/docker/headless-pairing/Dockerfile.build')
  })}\n`
)
