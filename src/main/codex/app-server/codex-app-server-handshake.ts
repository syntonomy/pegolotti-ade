import type { CodexAppServerConnection } from './codex-app-server-connection-types'

const initialized = new WeakMap<CodexAppServerConnection, Promise<void>>()

/** The caller owns the bound; null leaves cancellation to its startup signal. */
export function initializeCodexAppServerConnection(
  connection: CodexAppServerConnection,
  timeoutMs: number | null
): Promise<void> {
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
    .then(() => connection.notify('initialized'))
  initialized.set(connection, initialization)
  return initialization
}
