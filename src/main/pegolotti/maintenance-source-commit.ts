import canonicalProduct from '../../../resources/pegolotti/product.json'
import { pegolottiBuildSourceRef } from '../../shared/pegolotti-maintenance-validation'
import { gitExecFileAsync } from '../git/command-runner/git-exec-file'

const commitPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i

export async function readPegolottiMaintenanceSourceCommit(
  workspace: { path: string; head: string },
  build: string
): Promise<string> {
  const buildRef = pegolottiBuildSourceRef(build)
  const ref = buildRef ?? workspace.head
  if (!ref || (!buildRef && !commitPattern.test(ref))) {
    throw new Error('L’espace de maintenance ne désigne aucun commit Git exploitable.')
  }
  try {
    const options = { cwd: workspace.path, maxBuffer: 16_384, timeout: 10000 }
    const { stdout: resolved } = await gitExecFileAsync(
      ['rev-parse', '--verify', `${ref}^{commit}`],
      options
    )
    const commit = resolved.trim()
    if (!commitPattern.test(commit) || !commit.toLowerCase().startsWith(ref.toLowerCase())) {
      throw new Error('invalid_git_commit')
    }
    const { stdout } = await gitExecFileAsync(
      ['cat-file', 'blob', `${commit}:resources/pegolotti/product.json`],
      options
    )
    const marker: unknown = JSON.parse(stdout)
    if (
      typeof marker !== 'object' ||
      marker === null ||
      !('appId' in marker) ||
      marker.appId !== canonicalProduct.appId
    ) {
      throw new Error('invalid_pegolotti_source')
    }
    return commit
  } catch {
    throw new Error(
      'Le code Pegolotti de cette version doit être enregistré dans le dépôt de maintenance avant de lancer l’analyse.'
    )
  }
}
