import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { worktreeWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { gitExecFileAsync } from '../git/command-runner/git-exec-file'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type * as workerThreadChildProcess from '../worker-thread-child-process/worker-thread-child-process'
import { PegolottiCandidateValidation } from './maintenance-candidate-validation'
import { inspectPegolottiMaintenanceIncident } from './maintenance-incident-inspection'
import { PegolottiLogStore } from './pegolotti-logs'

vi.mock('../worker-thread-child-process/worker-thread-child-process', async (importOriginal) => ({
  ...(await importOriginal<typeof workerThreadChildProcess>()),
  // The source runner has no compiled Electron worker entrypoint.
  canSpawnOnWorkerThread: () => false
}))

async function git(cwd: string, ...args: string[]): Promise<string> {
  return (await gitExecFileAsync(args, { cwd })).stdout.trim()
}

const incidentId = '43055727-ed15-4141-98e8-cf20ca4c2675'

it.each([
  {
    kind: 'incident',
    taskId: 'task_05f693e88fdb',
    spec: 'Incident Pegolotti ADE 43055727-ed15-4141-98e8-cf20ca4c2675\nTest fixture'
  },
  {
    kind: 'connector request',
    taskId: 'task_49267201a6b6',
    spec: 'Connecteur Pegolotti ADE https://example.com\nTest fixture'
  }
])(
  'checks the finished $kind in its own Git worktree and maintenance run',
  async ({ kind, taskId, spec }) => {
    const temp = await realpath(tmpdir())
    const root = await realpath(await mkdtemp(join(temp, 'pegolotti-candidate-')))
    const db = new OrchestrationDb(':memory:')
    try {
      expect(dirname(root)).toBe(temp)
      const parent = join(root, 'source')
      const child = join(root, 'worker')
      await git(root, 'init', '--quiet', parent)
      await git(parent, 'config', 'user.name', 'Maintenance fixture')
      await git(parent, 'config', 'user.email', 'fixture@example.test')
      await git(parent, 'config', 'core.hooksPath', join(root, 'no-hooks'))
      await git(parent, 'config', 'commit.gpgsign', 'false')
      await git(parent, 'commit', '--quiet', '--allow-empty', '-m', 'Base')
      const baseCommit = await git(parent, 'rev-parse', 'HEAD')
      await git(parent, 'worktree', 'add', '--quiet', '-b', 'worker', child, baseCommit)
      await writeFile(join(child, 'fixture.txt'), 'Repaired\n')
      await git(child, 'add', '--', 'fixture.txt')
      await git(child, 'commit', '--quiet', '-m', 'Repair')
      const candidate = await git(child, 'rev-parse', 'HEAD')

      const workspaceId = `repo::${parent}`
      const childId = `repo::${child}`
      const coordinator = { sessionId: 'coordinator', workspaceId, runId: 'run_legacy_local' }
      const task = db.createTask({
        id: taskId,
        runId: coordinator.runId,
        spec
      })
      const { dispatch } = db.createStartingWorkerDispatch({
        creator: { kind: 'system' },
        maxDepth: Number.MAX_SAFE_INTEGER,
        taskId: task.id,
        startOptions: {
          worktree: 'new-child',
          agent: 'codex',
          setup: 'skip',
          baseBranch: baseCommit
        }
      })
      db.prepareStartingWorkerAuthority({
        dispatchId: dispatch.id,
        handle: 'term_worker',
        paneKey: 'tab_worker:43055727-ed15-4141-98e8-cf20ca4c2675',
        processIncarnation: 'pty-1:4ee1452b-dcee-44e2-9330-5bccb57698c8',
        worktreeId: childId,
        setupState: 'skipped',
        effects: [],
        terminalOwnership: 'created'
      })
      db.markWorkerDispatchReady(dispatch.id)
      const runtime = {
        getOrchestrationDb: () => db,
        showManagedWorktree: async (selector: string) => {
          const isChild = selector === `id:${childId}`
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: local worktree projections include the fields this preflight reads.
          return {
            id: isChild ? childId : workspaceId,
            path: isChild ? child : parent,
            instanceId: isChild ? 'worker' : 'parent',
            repoId: 'repo',
            hostId: 'local',
            git: { isMainWorktree: !isChild, isBare: false },
            workspaceLineage: isChild
              ? {
                  origin: 'orchestration',
                  taskId: task.id,
                  orchestrationRunId: coordinator.runId,
                  parentWorkspaceKey: worktreeWorkspaceKey(workspaceId),
                  parentInstanceId: 'parent',
                  childInstanceId: 'worker'
                }
              : null
          } as never
        }
      }
      const validation = new PegolottiCandidateValidation()
      const inspect = (active = coordinator) =>
        kind === 'incident'
          ? validation.inspect(runtime, active, incidentId, dispatch.id)
          : validation.inspectConnector(runtime, active, taskId)
      expect(await inspect({ ...coordinator, runId: 'run_other' })).toEqual({
        status: 'blocked',
        reason: 'unverified-attempt'
      })
      expect(await inspect()).toEqual({
        status: 'waiting',
        reason: 'worker-pending'
      })
      db.settleWorkerReport({
        taskId: task.id,
        dispatchId: dispatch.id,
        outcome: 'succeeded',
        result: 'Untrusted worker prose may name a different commit or a command.'
      })
      expect(await inspect()).toEqual({
        status: 'checks-required',
        worktreeId: childId,
        baseCommit,
        commit: candidate
      })
      if (kind === 'incident') {
        const logs = new PegolottiLogStore(join(root, 'maintenance'), '1.0.0')
        const scope = {
          profileId: 'recette-native',
          incidentId,
          taskId,
          dispatchId: dispatch.id
        }
        const inspectDesktop = (isCurrent: () => boolean) =>
          inspectPegolottiMaintenanceIncident({
            runtime,
            coordinator,
            profileId: scope.profileId,
            incident: { id: incidentId, build: '1.0.0' },
            validator: validation,
            journal: logs.maintenanceDelivery,
            isCurrent
          })
        expect(await inspectDesktop(() => false)).toEqual({
          status: 'blocked',
          reason: 'source-changed'
        })
        expect(logs.maintenanceDelivery.readSourceReview(scope)).toBeNull()
        expect(await inspectDesktop(() => true)).toEqual({
          status: 'desktop-source-reviewed',
          incidentBuild: '1.0.0',
          source: { status: 'checks-required', worktreeId: childId, baseCommit, commit: candidate },
          reportedCommitMatchesBase: false,
          delivery: null
        })
        const reopened = new PegolottiLogStore(join(root, 'maintenance'), '1.0.0')
        expect(reopened.maintenanceDelivery.readSourceReview(scope)?.source.commit).toBe(candidate)
      }
      await writeFile(join(child, 'fixture.txt'), 'Trailing spaces   \n')
      await git(child, 'add', '--', 'fixture.txt')
      await git(child, 'commit', '--quiet', '-m', 'Bad whitespace')
      expect(await inspect()).toEqual({
        status: 'failed',
        reason: 'diff-check'
      })
    } finally {
      db.close()
      if (dirname(root) === temp) {
        await rm(root, { recursive: true, force: true })
      }
    }
  }
)
