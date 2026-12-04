import {
  providerDiagnostic,
  type ProviderDiagnostic
} from '../../../shared/agent-session/failures/agent-session-failure'

/** Codex answered the call and refused it, rather than timing out or exiting. */
export class CodexAppServerRequestError extends Error {
  /** Codex's own `error.message`, kept apart from the Orca text around it. */
  readonly providerDiagnostic?: ProviderDiagnostic
  readonly data?: unknown

  constructor(
    readonly method: string,
    readonly code: number | null,
    message: string,
    providerMessage?: string,
    data?: unknown
  ) {
    super(message)
    this.name = 'CodexAppServerRequestError'
    Object.defineProperty(this, 'data', { value: data, enumerable: false })
    const diagnostic =
      providerMessage === undefined ? undefined : providerDiagnostic(providerMessage, 'person')
    if (diagnostic) {
      this.providerDiagnostic = diagnostic
    }
  }
}

export function isCodexAppServerRequestError(error: unknown): error is CodexAppServerRequestError {
  return error instanceof Error && error.name === 'CodexAppServerRequestError'
}

/** Only method-not-found proves absence rather than a transient provider failure. */
export function isCodexMethodNotFoundError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false
  }
  const { code, message } = error as { code?: unknown; message?: unknown }
  return code === -32601 || /method not found/i.test(typeof message === 'string' ? message : '')
}

/** Missing app-server subcommand or RPC method; only this class marks capability caches unsupported. */
export class CodexAppServerUnsupportedError extends Error {
  constructor(
    message: string,
    readonly method?: string,
    readonly code?: number
  ) {
    super(message)
    this.name = 'CodexAppServerUnsupportedError'
  }
}

export class CodexAppServerTimeoutError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CodexAppServerTimeoutError'
  }
}
