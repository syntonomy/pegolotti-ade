import { realpath } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import { z } from 'zod'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { isWslUncPath } from '../../shared/file-access/wsl-paths'
import type { PegolottiCandidatePreflight } from '../../shared/pegolotti-maintenance-validation'
import { worktreeWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { gitExecFileAsync } from '../git/command-runner/git-exec-file'
import {
  gitOptionalLocksDisabledEnv,
  offlineGitEnv
} from '../git/command-runner/git-environment/git-process-env'
import { runtimePathsEqual } from '../runtime/workspaces/catalog/runtime-worktree-path-identity'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { readPegolottiConnectorTask } from './connector-onboarding'
import {
  readPegolottiIncidentTask,
  type PegolottiIncidentTaskReference,
  type PegolottiMaintenanceCoordinator
} from './incident-orchestration'

type CandidateRuntime = Pick<OrcaRuntimeService, 'getOrchestrationDb' | 'showManagedWorktree'>
type CandidateWorktree = Awaited<ReturnType<CandidateRuntime['showManagedWorktree']>>
type PendingInspection = {
  runtime: CandidateRuntime
  key: string
  promise: Promise<PegolottiCandidatePreflight>
}

const commit = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)
const maintenanceStart = z.object({
  worktree: z.literal('new-child'),
  agent: z.literal('codex'),
  setup: z.literal('skip'),
  baseBranch: commit
})
const diffOptions = ['--no-ext-diff', '--no-textconv', '--ignore-submodules=none']

function parseStartOptions(value: string) {
  try {
    return maintenanceStart.parse(JSON.parse(value))
  } catch {
    return null
  }
}

function git(path: string, args: string[]) {
  return gitExecFileAsync(['--no-replace-objects', '-c', 'core.fsmonitor=false', ...args], {
    cwd: path,
    env: offlineGitEnv(gitOptionalLocksDisabledEnv()),
    timeout: 10_000,
    maxBuffer: 256 * 1024
  })
}

function isExitCode(error: unknown, code: number): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === code
}

async function head(path: string): Promise<string> {
  const { stdout } = await git(path, ['rev-parse', '--verify', 'HEAD^{commit}'])
  return commit.parse(stdout.trim())
}

async function gitDirectories(path: string): Promise<{ gitDir: string; commonDir: string }> {
  const { stdout } = await git(path, ['rev-parse', '--absolute-git-dir', '--git-common-dir'])
  const [gitDir, commonDir, ...unexpected] = stdout.trimEnd().split(/\r?\n/)
  if (!gitDir || !commonDir || unexpected.length || !isAbsolute(gitDir)) {
    throw new Error('The checkout has no verified Git directories.')
  }
  const [canonicalGitDir, canonicalCommonDir] = await Promise.all([
    realpath(gitDir),
    realpath(resolve(path, commonDir))
  ])
  return { gitDir: canonicalGitDir, commonDir: canonicalCommonDir }
}

function isLocalGitCheckout(worktree: CandidateWorktree): boolean {
  return (
    worktree.hostId === LOCAL_EXECUTION_HOST_ID &&
    isAbsolute(worktree.path) &&
    !isWslUncPath(worktree.path) &&
    !worktree.git.isBare
  )
}

function isMaintenanceChild(
  parent: CandidateWorktree,
  child: CandidateWorktree,
  taskId: string,
  runId: string
): boolean {
  const lineage = child.workspaceLineage
  return (
    isLocalGitCheckout(parent) &&
    isLocalGitCheckout(child) &&
    !child.git.isMainWorktree &&
    child.repoId === parent.repoId &&
    child.id !== parent.id &&
    lineage?.origin === 'orchestration' &&
    lineage.taskId === taskId &&
    lineage.orchestrationRunId === runId &&
    lineage.parentWorkspaceKey === worktreeWorkspaceKey(parent.id) &&
    !!parent.instanceId &&
    lineage.parentInstanceId === parent.instanceId &&
    !!child.instanceId &&
    lineage.childInstanceId === child.instanceId
  )
}

async function inspectDiff(
  parentPath: string,
  childPath: string,
  worktreeId: string,
  baseCommit: string
): Promise<PegolottiCandidatePreflight> {
  const [parent, child] = await Promise.all([gitDirectories(parentPath), gitDirectories(childPath)])
  if (
    !runtimePathsEqual(parent.commonDir, child.commonDir) ||
    runtimePathsEqual(parent.gitDir, child.gitDir)
  ) {
    return { status: 'blocked', reason: 'unverified-worktree' }
  }
  const candidate = await head(childPath)
  if (candidate === baseCommit) {
    return { status: 'failed', reason: 'no-commit' }
  }
  try {
    await git(parentPath, ['merge-base', '--is-ancestor', baseCommit, candidate])
  } catch (error) {
    if (isExitCode(error, 1)) {
      return { status: 'failed', reason: 'unrelated-commit' }
    }
    throw error
  }
  try {
    await git(parentPath, ['diff', ...diffOptions, '--quiet', baseCommit, candidate, '--'])
    return { status: 'failed', reason: 'no-commit' }
  } catch (error) {
    if (!isExitCode(error, 1)) {
      throw error
    }
  }
  try {
    await git(parentPath, ['diff', ...diffOptions, '--check', baseCommit, candidate, '--'])
  } catch (error) {
    if (isExitCode(error, 2)) {
      return { status: 'failed', reason: 'diff-check' }
    }
    throw error
  }
  if ((await head(childPath)) !== candidate) {
    return { status: 'blocked', reason: 'source-changed' }
  }
  return { status: 'checks-required', worktreeId, baseCommit, commit: candidate }
}

async function inspectMaintenanceAttempt(
  runtime: CandidateRuntime,
  coordinator: PegolottiMaintenanceCoordinator,
  task: PegolottiIncidentTaskReference,
  dispatchId: string
): Promise<PegolottiCandidatePreflight> {
  const db = runtime.getOrchestrationDb()
  const dispatch = db.getDispatchContextById(dispatchId)
  const worker = db.getWorkerDispatch(dispatchId)
  if (
    !dispatch ||
    task.runId !== coordinator.runId ||
    dispatch.run_id !== task.runId ||
    dispatch.task_id !== task.taskId ||
    db.getDispatchContext(task.taskId)?.id !== dispatchId ||
    db.getFederatedDispatch(dispatchId)
  ) {
    return { status: 'blocked', reason: 'unverified-attempt' }
  }
  if (
    task.status === 'failed' ||
    dispatch.status === 'failed' ||
    dispatch.status === 'circuit_broken' ||
    worker?.state === 'abandoned'
  ) {
    return { status: 'failed', reason: 'worker-failed' }
  }
  if (task.status !== 'completed' || dispatch.status !== 'completed') {
    return { status: 'waiting', reason: 'worker-pending' }
  }
  if (
    worker?.state !== 'succeeded' ||
    worker.stage !== 'settled' ||
    !worker.worktree_id ||
    worker.worktree_id === coordinator.workspaceId
  ) {
    return { status: 'blocked', reason: 'unverified-attempt' }
  }
  const start = parseStartOptions(worker.start_options)
  if (!start) {
    return { status: 'blocked', reason: 'missing-base' }
  }
  const [parent, child] = await Promise.all([
    runtime.showManagedWorktree(`id:${coordinator.workspaceId}`, LOCAL_EXECUTION_HOST_ID),
    runtime.showManagedWorktree(`id:${worker.worktree_id}`, LOCAL_EXECUTION_HOST_ID)
  ]).catch(() => [null, null] as const)
  if (
    !parent ||
    !child ||
    parent.id !== coordinator.workspaceId ||
    child.id !== worker.worktree_id ||
    !isMaintenanceChild(parent, child, task.taskId, task.runId)
  ) {
    return { status: 'blocked', reason: 'unverified-worktree' }
  }
  const result = await inspectDiff(parent.path, child.path, child.id, start.baseBranch)
  return db.getDispatchContext(task.taskId)?.id === dispatchId
    ? result
    : { status: 'blocked', reason: 'source-changed' }
}

export class PegolottiCandidateValidation {
  private active: PendingInspection | undefined

  inspect(
    runtime: CandidateRuntime,
    coordinator: PegolottiMaintenanceCoordinator,
    incidentId: string,
    dispatchId: string
  ): Promise<PegolottiCandidatePreflight> {
    return this.inspectTask(
      runtime,
      coordinator,
      readPegolottiIncidentTask(runtime, incidentId),
      dispatchId
    )
  }

  inspectConnector(
    runtime: CandidateRuntime,
    coordinator: PegolottiMaintenanceCoordinator,
    taskId: string
  ): Promise<PegolottiCandidatePreflight> {
    const task = readPegolottiConnectorTask(runtime, taskId)
    const dispatch = task ? runtime.getOrchestrationDb().getDispatchContext(task.taskId) : null
    return this.inspectTask(runtime, coordinator, task, dispatch?.id)
  }

  private inspectTask(
    runtime: CandidateRuntime,
    coordinator: PegolottiMaintenanceCoordinator,
    task: PegolottiIncidentTaskReference | null,
    dispatchId?: string
  ): Promise<PegolottiCandidatePreflight> {
    if (!task || task.runId !== coordinator.runId) {
      return Promise.resolve({ status: 'blocked', reason: 'unverified-attempt' })
    }
    if (!dispatchId) {
      return Promise.resolve({ status: 'waiting', reason: 'worker-pending' })
    }
    const key = JSON.stringify([
      coordinator.runId,
      coordinator.workspaceId,
      task.taskId,
      dispatchId
    ])
    if (this.active) {
      return this.active.runtime === runtime && this.active.key === key
        ? this.active.promise
        : Promise.resolve({ status: 'waiting', reason: 'inspection-busy' })
    }
    const promise = inspectMaintenanceAttempt(runtime, coordinator, task, dispatchId)
      .catch((): PegolottiCandidatePreflight => ({ status: 'failed', reason: 'git-unavailable' }))
      .finally(() => {
        this.active = undefined
      })
    this.active = { runtime, key, promise }
    return promise
  }
}
