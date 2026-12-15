import { parseCliVersion } from '../../../shared/app-lifecycle/identity/app-version'
import type { CodexAppServerConnection } from './codex-app-server-connection-types'

const initialized = new WeakMap<CodexAppServerConnection, Promise<string | null>>()

/** Codex answers `initialize` with `<originator>/<its build version> (…)`. */
function codexVersionFromInitialize(result: unknown): string | null {
  const userAgent =
    typeof result === 'object' && result !== null && 'userAgent' in result ? result.userAgent : null
  const build = typeof userAgent === 'string' ? /^[^\s/]+\/(\S+)/.exec(userAgent)?.[1] : null
  return build ? parseCliVersion(build) : null
}

/** Resolves to the running Codex's own version, null when it does not say.
 *  The caller owns the bound; null leaves cancellation to its startup signal. */
export function initializeCodexAppServerConnection(
  connection: CodexAppServerConnection,
  timeoutMs: number | null
): Promise<string | null> {
  const pending = initialized.get(connection)
  if (pending) {
    return pending
  }
  const initialization = connection
    .request(
      'initialize',
      {
        clientInfo: { name: 'orca_desktop', title: 'Orca', version: '0.0.0' },
        capabilities: {
          experimentalApi: true,
          requestAttestation: false,
          mcpServerOpenaiFormElicitation: false,
          extensions: {}
        }
      },
      { timeoutMs }
    )
    .then((result) => {
      connection.notify('initialized')
      return codexVersionFromInitialize(result)
    })
  initialized.set(connection, initialization)
  return initialization
}
