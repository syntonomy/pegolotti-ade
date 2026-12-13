import { PEGOLOTTI_CONNECTOR_MANIFEST_MAX_BYTES } from '../../shared/pegolotti-connector-program'
import { isAbsolute } from 'node:path'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { isWslUncPath } from '../../shared/file-access/wsl-paths'
import type { PegolottiCandidatePreflight } from '../../shared/pegolotti-maintenance-validation'
import { gitExecFileAsync } from '../git/command-runner/git-exec-file'
import {
  gitOptionalLocksDisabledEnv,
  offlineGitEnv
} from '../git/command-runner/git-environment/git-process-env'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { pegolottiConnectorManifestPath } from './connector-onboarding'
import type { PegolottiMaintenanceCoordinator } from './incident-orchestration'

const maxManifestBytes = PEGOLOTTI_CONNECTOR_MANIFEST_MAX_BYTES
const gitHash = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/

export async function readPegolottiConnectorCandidateBlob(
  runtime: Pick<OrcaRuntimeService, 'showManagedWorktree'>,
  coordinator: PegolottiMaintenanceCoordinator,
  taskId: string,
  { commit }: Extract<PegolottiCandidatePreflight, { status: 'checks-required' }>
): Promise<string | null> {
  const path = pegolottiConnectorManifestPath(taskId)
  const parent = await runtime.showManagedWorktree(
    `id:${coordinator.workspaceId}`,
    LOCAL_EXECUTION_HOST_ID
  )
  if (
    !gitHash.test(commit) ||
    parent.id !== coordinator.workspaceId ||
    parent.hostId !== LOCAL_EXECUTION_HOST_ID ||
    parent.isArchived ||
    parent.git.isBare ||
    !isAbsolute(parent.path) ||
    isWslUncPath(parent.path)
  ) {
    throw new Error('L’espace du candidat n’est plus vérifié.')
  }
  const git = (args: string[]) =>
    gitExecFileAsync(['--no-replace-objects', '-c', 'core.fsmonitor=false', ...args], {
      cwd: parent.path,
      env: offlineGitEnv(gitOptionalLocksDisabledEnv()),
      timeout: 10_000,
      maxBuffer: maxManifestBytes
    })
  const { stdout: listing } = await git(['ls-tree', '-z', commit, '--', path])
  if (listing === '') {
    return null
  }
  const [line, end, extra] = listing.split('\0')
  const [metadata, filename] = line?.split('\t') ?? []
  const entry = metadata && /^(?:100644|100755) blob ([a-f0-9]{40,64})$/u.exec(metadata)
  if (
    end !== '' ||
    extra !== undefined ||
    !entry ||
    !gitHash.test(entry[1]!) ||
    filename !== path
  ) {
    return ''
  }
  const objectId = entry[1]!
  const { stdout: size } = await git(['cat-file', '-s', objectId])
  const length = Number(size.trim())
  if (!Number.isSafeInteger(length) || length < 1 || length > maxManifestBytes) {
    return ''
  }
  return (await git(['cat-file', 'blob', objectId])).stdout
}
