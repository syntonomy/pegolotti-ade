import type { AgentSessionAccountHome } from '../../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import type {
  AgentSessionRecord,
  AgentSessionExecutionLocation
} from '../../../../shared/agent-session/lifecycle/agent-session-record'
import { AgentSessionAcquisitionRefusal } from './structured-agent-session-adapter-errors'

export type AgentSessionSharingContext = {
  agent: string
  sessionId?: string
  hostId?: string
  location?: AgentSessionExecutionLocation
  accountHome?: AgentSessionAccountHome | null
  launchDirectory?: string
  options?: Readonly<Record<string, string>>
  record?: AgentSessionRecord
  launchEnv?: Readonly<Record<string, string>>
  launchArgs?: readonly string[]
}

export type AgentSessionSharingDestination = {
  providerName: string
  endpoint: string
  destinationKey: string
}

export type AgentSessionSharingAuthorization = {
  assertCurrent: () => void
  destinationKey?: string
}

export type AgentSessionSharingPolicy = {
  authorize: (context: AgentSessionSharingContext) => Promise<AgentSessionSharingAuthorization>
  subscribe: (changed: () => void) => () => void
  revoked?: (sessionId: string) => void
}

export type AgentSessionSharingLease = AgentSessionSharingAuthorization & {
  signal: AbortSignal
}

export class StructuredAgentSessionSharingGuard {
  private readonly sessions = new Map<string, AgentSessionSharingLease>()
  private readonly background = new Set<AgentSessionSharingLease>()
  private readonly controllers = new WeakMap<AgentSessionSharingLease, AbortController>()
  private readonly unsubscribe: (() => void) | undefined
  private stopped = false
  private readonly unrestrictedController = new AbortController()
  private readonly unrestricted: AgentSessionSharingLease = {
    assertCurrent: () => this.assertRunning(),
    signal: this.unrestrictedController.signal
  }

  constructor(
    private readonly policy: AgentSessionSharingPolicy | undefined,
    private readonly stopSession: (sessionId: string) => Promise<boolean>,
    private readonly stopNaming: () => void
  ) {
    this.unsubscribe = policy?.subscribe(() => this.reconcile())
  }

  async acquire(context: AgentSessionSharingContext & { sessionId: string }) {
    const lease = await this.authorize(context)
    const previous = this.sessions.get(context.sessionId)
    if (previous) {
      this.controllers.get(previous)?.abort(new Error('pegolotti_ai_sharing_acquisition_replaced'))
    }
    lease.assertCurrent()
    this.sessions.set(context.sessionId, lease)
    return lease
  }

  session(sessionId: string): AgentSessionSharingLease {
    this.assertRunning()
    const lease = this.policy ? this.sessions.get(sessionId) : this.unrestricted
    if (!lease) {
      throw new AgentSessionAcquisitionRefusal(
        'pegolotti_ai_sharing_consent_required',
        'aiSharingConsentRequired'
      )
    }
    lease.assertCurrent()
    return lease
  }

  async live(
    sessionId: string,
    readDestination: () => Promise<AgentSessionSharingDestination | null>
  ): Promise<AgentSessionSharingLease> {
    const lease = this.session(sessionId)
    if (!this.policy) {
      return lease
    }
    const destination = await readDestination()
    lease.assertCurrent()
    if (!destination || destination.destinationKey !== lease.destinationKey) {
      const error = new AgentSessionAcquisitionRefusal(
        'pegolotti_ai_sharing_destination_changed',
        destination ? 'aiSharingRevoked' : 'aiSharingDestinationUnresolved'
      )
      this.controllers.get(lease)?.abort(error)
      this.reconcileStoppedSession(sessionId)
      throw error
    }
    return lease
  }

  async independent<T>(
    context: AgentSessionSharingContext,
    run: (lease: AgentSessionSharingLease) => Promise<T> | T
  ): Promise<T> {
    const lease = await this.authorize(context)
    lease.assertCurrent()
    this.background.add(lease)
    try {
      return await run(lease)
    } finally {
      this.background.delete(lease)
    }
  }

  /** Work on a chat's own conversation reuses the lease its launch was authorized under; a record
   *  at rest carries no launch environment, so its destination cannot be proven and it is skipped. */
  async ownConversation<T>(
    record: AgentSessionRecord,
    run: () => Promise<T> | T
  ): Promise<T | undefined> {
    if (this.policy && this.sessions.has(record.sessionId)) {
      this.session(record.sessionId)
      return run()
    }
    try {
      return await this.independent({ agent: record.provider, record }, run)
    } catch (error) {
      if (
        error instanceof AgentSessionAcquisitionRefusal &&
        error.reason === 'aiSharingDestinationUnresolved'
      ) {
        return undefined
      }
      throw error
    }
  }

  release(sessionId: string): void {
    const lease = this.sessions.get(sessionId)
    if (lease) {
      this.controllers.get(lease)?.abort(new Error('pegolotti_ai_sharing_acquisition_released'))
    }
    this.sessions.delete(sessionId)
  }

  stop(): void {
    this.stopped = true
    this.unrestrictedController.abort(new Error('pegolotti_ai_sharing_stopped'))
    this.unsubscribe?.()
    for (const lease of [...this.sessions.values(), ...this.background]) {
      this.controllers.get(lease)?.abort(new Error('pegolotti_ai_sharing_stopped'))
    }
  }

  private async authorize(context: AgentSessionSharingContext): Promise<AgentSessionSharingLease> {
    this.assertRunning()
    if (!this.policy) {
      return this.unrestricted
    }
    const authorization = await this.policy.authorize(context)
    this.assertRunning()
    authorization.assertCurrent()
    const controller = new AbortController()
    const lease = {
      destinationKey: authorization.destinationKey,
      signal: controller.signal,
      assertCurrent: () => {
        this.assertRunning()
        controller.signal.throwIfAborted()
        authorization.assertCurrent()
      }
    }
    this.controllers.set(lease, controller)
    return lease
  }

  private assertRunning(): void {
    if (this.stopped) {
      throw new Error('pegolotti_ai_sharing_stopped')
    }
  }

  private reconcile(): void {
    let namingRevoked = false
    for (const [sessionId, lease] of this.sessions) {
      if (this.revokeIfNeeded(lease)) {
        namingRevoked = true
        this.reconcileStoppedSession(sessionId)
      }
    }
    for (const lease of this.background) {
      namingRevoked = this.revokeIfNeeded(lease) || namingRevoked
    }
    if (namingRevoked) {
      this.stopNaming()
    }
  }

  private reconcileStoppedSession(sessionId: string): void {
    this.policy?.revoked?.(sessionId)
    void this.stopSession(sessionId).catch(() => {
      console.warn('[pegolotti-ai-sharing] Provider shutdown requires another attempt.')
    })
  }

  private revokeIfNeeded(lease: AgentSessionSharingLease): boolean {
    if (lease.signal.aborted) {
      return false
    }
    try {
      lease.assertCurrent()
      return false
    } catch (error) {
      this.controllers.get(lease)?.abort(error)
      return true
    }
  }
}

export function sharingSignal(lease: AgentSessionSharingLease, signal?: AbortSignal): AbortSignal {
  return signal ? AbortSignal.any([signal, lease.signal]) : lease.signal
}
