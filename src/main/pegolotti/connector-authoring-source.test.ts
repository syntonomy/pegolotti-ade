import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { pegolottiConnectorManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { getRepoMainWorktreeId } from '../../shared/worktree/id'
import { gitExecFileAsync } from '../git/command-runner/git-exec-file'
import type * as pdfClient from '../google/google-pdf-text-client'
import type * as workerThreadChildProcess from '../worker-thread-child-process/worker-thread-child-process'
import { connectorAuthoringSeed } from './connector-authoring-seed'
import { preparePegolottiConnectorAuthoringSource } from './connector-authoring-source'
import { readPegolottiConnectorCandidateBlob } from './connector-candidate-artifact'
import { runPegolottiConnectorRecipe } from './connector-recipe'

vi.mock('../google/google-pdf-text-client', async (original) => ({
  ...(await original<typeof pdfClient>()),
  pdfTextViaWorker: (await import('../google/google-pdf-text')).pdfText
}))

vi.mock('../worker-thread-child-process/worker-thread-child-process', async (original) => ({
  ...(await original<typeof workerThreadChildProcess>()),
  canSpawnOnWorkerThread: () => false
}))

it('updates a clean authoring contract while existing deliveries keep their source revision', async () => {
  const temporary = await realpath(tmpdir())
  const directory = await realpath(await mkdtemp(join(temporary, 'pegolotti-connectors-source-')))
  expect(dirname(directory)).toBe(temporary)
  try {
    const sourcePath = join(directory, 'connector-sources')
    await mkdir(sourcePath)
    for (const [file, content] of Object.entries(connectorAuthoringSeed('restaurant'))) {
      await writeFile(join(sourcePath, file), content)
    }
    const repo = { id: 'fixture-native-repo', path: sourcePath }
    const workspaceId = getRepoMainWorktreeId(repo)
    const git = (cwd: string, args: string[]) => gitExecFileAsync(args, { cwd, hostGit: true })
    const exactWorktree = async () => ({
      id: workspaceId,
      repoId: repo.id,
      path: sourcePath,
      hostId: 'local',
      head: (await git(sourcePath, ['rev-parse', 'HEAD'])).stdout.trim(),
      isArchived: false,
      git: { isMainWorktree: true, isBare: false }
    })
    let cachedHead: string | undefined
    // SAFETY: the local fixture substitutes only the runtime registration and worktree projection.
    const runtime = {
      addRepo: vi.fn(async () => repo),
      showManagedWorktree: vi.fn(async () => {
        const worktree = await exactWorktree()
        return cachedHead ? { ...worktree, head: cachedHead } : worktree
      }),
      invalidateWorktreeCatalog: vi.fn(() => {
        cachedHead = undefined
      })
    } as unknown as Parameters<typeof preparePegolottiConnectorAuthoringSource>[0]
    const prepare = (profileId = 'restaurant') =>
      preparePegolottiConnectorAuthoringSource(runtime, directory, profileId, () => {})
    const [first, duplicate] = await Promise.all([prepare(), prepare()])
    expect(first).toEqual(duplicate)
    expect(first).toMatchObject({ repoId: repo.id, workspaceId })
    expect((await git(sourcePath, ['rev-list', '--count', 'HEAD'])).stdout.trim()).toBe('1')
    expect((await git(sourcePath, ['remote'])).stdout).toBe('')
    await expect(prepare('other-restaurant')).rejects.toThrow('contrat local')

    const child = join(directory, 'task-worktree')
    await git(sourcePath, ['worktree', 'add', '--quiet', '--detach', child, first.baseCommit])
    const manifest = pegolottiConnectorManifestSchema.parse({
      ...JSON.parse(await readFile(join(child, 'connector-json.example.json'), 'utf8')),
      name: 'Comptoir indépendant',
      origin: 'https://comptoir-independent.example.com',
      checkout: { state: 'supported', cartPath: '/panier', reviewPath: '/commande/recapitulatif' }
    })
    const taskId = 'task_6f2b8d30c1aa'
    const path = `connectors/${taskId}.json`
    await mkdir(join(child, 'connectors'))
    await writeFile(join(child, path), JSON.stringify(manifest), { flag: 'wx' })
    await git(child, ['add', '--', path])
    await git(child, ['commit', '--quiet', '-m', 'Nouveau manifeste'])
    const commit = (await git(child, ['rev-parse', 'HEAD'])).stdout.trim()
    await writeFile(join(child, path), 'another uncommitted document')
    const blob = await readPegolottiConnectorCandidateBlob(
      runtime,
      { sessionId: 'fixture', workspaceId, runId: 'fixture-run' },
      taskId,
      {
        status: 'checks-required',
        worktreeId: 'fixture-child',
        baseCommit: first.baseCommit,
        commit
      }
    )
    expect(blob).toBe(JSON.stringify(manifest))
    await expect(
      runPegolottiConnectorRecipe(pegolottiConnectorManifestSchema.parse(JSON.parse(blob!)))
    ).resolves.toMatchObject({
      source: 'fixture',
      invoices: { mode: 'manual' },
      orders: 'portal',
      checkout: { state: 'supported', cartPath: '/panier', reviewPath: '/commande/recapitulatif' }
    })

    const schemaPath = join(sourcePath, 'connector.schema.json')
    const currentSchema = await readFile(schemaPath, 'utf8')
    const previousSchema = JSON.parse(currentSchema)
    for (const version of previousSchema.oneOf) {
      delete version.properties.checkout
    }
    await writeFile(schemaPath, JSON.stringify(previousSchema))
    await expect(prepare()).rejects.toThrow('contrat local')
    await git(sourcePath, ['add', '--', 'connector.schema.json'])
    await git(sourcePath, ['commit', '--quiet', '-m', 'Contrat initial'])
    const previous = (await git(sourcePath, ['rev-parse', 'HEAD'])).stdout.trim()
    cachedHead = previous
    const updated = await prepare()
    expect(updated.workspaceId).toBe(workspaceId)
    expect((await git(sourcePath, ['rev-parse', `${updated.baseCommit}^`])).stdout.trim()).toBe(
      previous
    )
    expect(await readFile(schemaPath, 'utf8')).toBe(currentSchema)
    expect((await git(child, ['rev-parse', 'HEAD'])).stdout.trim()).toBe(commit)
    expect(await prepare()).toEqual(updated)
  } finally {
    if (dirname(directory) === temporary) {
      await rm(directory, { recursive: true, force: true })
    }
  }
}, 90_000)
