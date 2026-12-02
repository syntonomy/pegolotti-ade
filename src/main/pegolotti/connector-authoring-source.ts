import { mkdir, lstat, readFile, readdir, realpath, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { isWslUncPath } from '../../shared/file-access/wsl-paths'
import { getRepoMainWorktreeId } from '../../shared/worktree/id'
import { gitExecFileAsync } from '../git/command-runner/git-exec-file'
import { offlineGitEnv } from '../git/command-runner/git-environment/git-process-env'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { runtimePathsEqual } from '../runtime/workspaces/catalog/runtime-worktree-path-identity'
import { connectorAuthoringSeed } from './connector-authoring-seed'

const folder = 'connector-sources'
const projectName = 'Connecteurs Pegolotti'
const identity = { name: 'Pegolotti Connecteurs', email: 'connecteurs@pegolotti.invalid' }
const gitObjectId = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
const pending = new Map<string, { profileId: string; result: Promise<SeededSource> }>()

type SeededSource = { path: string; commit: string }
type Authority = () => void
type Runtime = Pick<
  OrcaRuntimeService,
  'addRepo' | 'showManagedWorktree' | 'invalidateWorktreeCatalog'
>

function errorCode(error: unknown, code: string | number): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === code
}

async function fileState(path: string) {
  return lstat(path).catch((error: unknown) => {
    if (errorCode(error, 'ENOENT')) {
      return null
    }
    throw error
  })
}

function sourceGit(path: string, assertCurrent: Authority) {
  const env = offlineGitEnv()
  for (const key of Object.keys(env)) {
    if (/^GIT_/i.test(key) && !['GIT_NO_LAZY_FETCH', 'GIT_ALLOW_PROTOCOL'].includes(key)) {
      delete env[key]
    }
  }
  env.GIT_CONFIG_NOSYSTEM = '1'
  env.GIT_CONFIG_GLOBAL = join(path, '.git', 'empty-global-config')
  return async (args: string[], stdin?: string): Promise<string> => {
    assertCurrent()
    const result = await gitExecFileAsync(
      [
        '--no-replace-objects',
        '-c',
        'core.fsmonitor=false',
        '-c',
        'core.autocrlf=false',
        '-c',
        'core.hooksPath=.git/no-hooks',
        ...args
      ],
      {
        cwd: path,
        hostGit: true,
        env,
        stdin,
        timeout: 10_000,
        maxBuffer: 128 * 1024,
        beforeStart: async () => {
          assertCurrent()
          return true
        }
      }
    )
    assertCurrent()
    return result.stdout
  }
}

async function ensureSeedFiles(
  path: string,
  files: Readonly<Record<string, string>>,
  assertCurrent: Authority
) {
  const filesHere = await readdir(path)
  if (filesHere.some((name) => name !== '.git' && !Object.hasOwn(files, name))) {
    throw new Error('Le dossier des connecteurs contient des fichiers d’une autre provenance.')
  }
  for (const [name, content] of Object.entries(files)) {
    const file = join(path, name)
    const status = await fileState(file)
    if (status) {
      if (
        !status.isFile() ||
        status.size !== Buffer.byteLength(content) ||
        (await readFile(file, 'utf8')) !== content
      ) {
        throw new Error('Le contrat local des connecteurs a été modifié.')
      }
    } else {
      assertCurrent()
      await writeFile(file, content, { flag: 'wx', mode: 0o600 })
    }
  }
}

async function head(git: ReturnType<typeof sourceGit>): Promise<string | null> {
  const commit = await git(['rev-parse', '--verify', 'HEAD^{commit}']).catch((error: unknown) => {
    if (errorCode(error, 128)) {
      return ''
    }
    throw error
  })
  const value = commit.trim()
  if (value && !gitObjectId.test(value)) {
    throw new Error('La révision locale des connecteurs est invalide.')
  }
  return value || null
}

async function updateSourceContract(
  path: string,
  git: ReturnType<typeof sourceGit>,
  commit: string,
  files: Readonly<Record<string, string>>
): Promise<string> {
  const entries = (await git(['ls-tree', '-rz', commit])).split('\0').filter(Boolean)
  const names = Object.keys(files)
  const tracked = entries.map((entry) => /^100644 blob [a-f0-9]+\t([^\r\n]+)$/.exec(entry)?.[1])
  if (tracked.length !== names.length || names.some((name) => !tracked.includes(name))) {
    throw new Error('La révision du contrat des connecteurs contient des fichiers imprévus.')
  }
  let changed = false
  for (const [name, content] of Object.entries(files)) {
    const blob = await git(['show', `${commit}:${name}`])
    const destination = join(path, name)
    const status = await fileState(destination)
    if (
      (name === 'pegolotti-connector-project.json' && blob !== content) ||
      !status?.isFile() ||
      status.size !== Buffer.byteLength(blob) ||
      (await readFile(destination, 'utf8')) !== blob
    ) {
      throw new Error('Le contrat local des connecteurs a été modifié.')
    }
    changed ||= blob !== content
  }
  if (!changed) {
    return commit
  }
  if (await git(['status', '--porcelain', '--untracked-files=all', '-z'])) {
    throw new Error('Le contrat local contient des modifications en cours.')
  }

  const manifest: string[] = []
  for (const [name, content] of Object.entries(files)) {
    const blob = (await git(['hash-object', '-w', '--stdin'], content)).trim()
    if (!gitObjectId.test(blob)) {
      throw new Error('Un fichier du contrat Pegolotti n’a pas été enregistré.')
    }
    manifest.push(`100644 blob ${blob}\t${name}\0`)
  }
  const tree = (await git(['mktree', '-z'], manifest.join(''))).trim()
  if (!gitObjectId.test(tree)) {
    throw new Error('La nouvelle arborescence du contrat est invalide.')
  }
  const next = (
    await git([
      '-c',
      'commit.gpgSign=false',
      'commit-tree',
      tree,
      '-p',
      commit,
      '-m',
      'Actualiser le contrat Pegolotti des connecteurs'
    ])
  ).trim()
  if (
    !gitObjectId.test(next) ||
    (await head(git)) !== commit ||
    (await git(['status', '--porcelain', '--untracked-files=all', '-z']))
  ) {
    throw new Error('Le contrat local a changé pendant sa mise à jour.')
  }
  // The fast-forward changes only the generated root. Existing task worktrees keep their base.
  await git(['merge', '--ff-only', next])
  if ((await head(git)) !== next) {
    throw new Error('Le nouveau contrat des connecteurs n’a pas été chargé.')
  }
  return next
}

async function seedSource(
  path: string,
  profileId: string,
  assertCurrent: Authority
): Promise<SeededSource> {
  assertCurrent()
  await mkdir(path, { mode: 0o700 }).catch((error: unknown) => {
    if (!errorCode(error, 'EEXIST')) {
      throw error
    }
  })
  if (!(await lstat(path)).isDirectory() || !runtimePathsEqual(await realpath(path), path)) {
    throw new Error('Le dossier des connecteurs doit rester dans le profil Pegolotti.')
  }
  const files = connectorAuthoringSeed(profileId)
  const gitPath = join(path, '.git')
  const gitStatus = await fileState(gitPath)
  if (
    gitStatus &&
    (!gitStatus.isDirectory() || !runtimePathsEqual(await realpath(gitPath), gitPath))
  ) {
    throw new Error('Le dépôt Git des connecteurs ne correspond pas à ce profil.')
  }
  if (gitStatus && !(await fileState(join(path, 'pegolotti-connector-project.json')))) {
    throw new Error('Le dossier des connecteurs contient déjà un dépôt Git inconnu.')
  }
  const git = sourceGit(path, assertCurrent)
  if (!gitStatus) {
    await ensureSeedFiles(path, files, assertCurrent)
    await git(['init', '--template='])
  }
  if (
    (await git(['remote'])).trim() ||
    !runtimePathsEqual((await git(['rev-parse', '--show-toplevel'])).trim(), path)
  ) {
    throw new Error('Le dépôt de rédaction des connecteurs doit être local à ce profil.')
  }
  let commit = await head(git)
  if (!commit) {
    await ensureSeedFiles(path, files, assertCurrent)
    await git(['config', '--local', 'user.name', identity.name])
    await git(['config', '--local', 'user.email', identity.email])
    await git(['config', '--local', 'commit.gpgSign', 'false'])
    await git(['config', '--local', 'core.hooksPath', join(gitPath, 'no-hooks')])
    const names = Object.keys(files)
    await git(['add', '--', ...names])
    const index = (await git(['diff', '--cached', '--name-only', '-z'])).split('\0').filter(Boolean)
    if (index.length !== names.length || index.some((name) => !Object.hasOwn(files, name))) {
      throw new Error('Le dépôt des connecteurs contient un premier commit imprévu.')
    }
    await git(['commit', '-m', 'Contrat Pegolotti des connecteurs'])
    commit = await head(git)
  }
  if (!commit) {
    throw new Error('Le contrat des connecteurs n’a pas de révision Git.')
  }
  return { path, commit: await updateSourceContract(path, git, commit, files) }
}

async function ensureSource(
  profileDirectory: string,
  profileId: string,
  assertCurrent: Authority
): Promise<SeededSource> {
  if (!isAbsolute(profileDirectory) || isWslUncPath(profileDirectory)) {
    throw new Error('Le dépôt des connecteurs doit être créé sur cet ordinateur.')
  }
  const path = join(await realpath(profileDirectory), folder)
  assertCurrent()
  const current = pending.get(path)
  if (current) {
    if (current.profileId !== profileId) {
      throw new Error('Le dépôt des connecteurs appartient à un autre profil.')
    }
    return current.result
  }
  const result = seedSource(path, profileId, assertCurrent).finally(() => pending.delete(path))
  pending.set(path, { profileId, result })
  return result
}

export async function preparePegolottiConnectorAuthoringSource(
  runtime: Runtime,
  profileDirectory: string,
  profileId: string,
  assertCurrent: Authority
) {
  const source = await ensureSource(profileDirectory, profileId, assertCurrent)
  assertCurrent()
  const repo = await runtime.addRepo(source.path, 'git', LOCAL_EXECUTION_HOST_ID, projectName)
  assertCurrent()
  const workspaceId = getRepoMainWorktreeId(repo)
  let workspace = await runtime.showManagedWorktree(`id:${workspaceId}`, LOCAL_EXECUTION_HOST_ID)
  if (workspace.head !== source.commit) {
    assertCurrent()
    runtime.invalidateWorktreeCatalog(repo.id)
    workspace = await runtime.showManagedWorktree(`id:${workspaceId}`, LOCAL_EXECUTION_HOST_ID)
  }
  assertCurrent()
  if (
    workspace.id !== workspaceId ||
    workspace.repoId !== repo.id ||
    workspace.hostId !== LOCAL_EXECUTION_HOST_ID ||
    !workspace.git.isMainWorktree ||
    workspace.git.isBare ||
    workspace.isArchived ||
    !runtimePathsEqual(await realpath(workspace.path), source.path) ||
    workspace.head !== source.commit
  ) {
    throw new Error('L’espace de rédaction des connecteurs n’est plus rattaché à ce profil.')
  }
  assertCurrent()
  return { repoId: repo.id, workspaceId, baseCommit: source.commit }
}
