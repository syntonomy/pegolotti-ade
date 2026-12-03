import type { StructuredAgentSessionAtRestCommands } from '../options/structured-agent-session-at-rest-commands'
import type { AgentChatPermissionChoice } from '../../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import type { AgentSessionJournalIdentity } from '../../../../shared/agent-session/journal/agent-session-journal-identity'
import type { AgentSessionExecutionLocation } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { StructuredAgentSessionAdapter as Adapter } from './structured-agent-session-adapter'
import type { StructuredAgentSessionAcquisitionReceipt } from '../startup/structured-agent-session-startup-attempt-contract'
import type {
  StructuredAgentRegistration,
  StructuredAgentRegistry
} from './structured-agent-registry'
import { stopSessionRoute, type SessionRoute } from './structured-agent-session-acquisition-route'

export abstract class StructuredAgentSessionRouterState {
  protected readonly routes = new Map<string, SessionRoute>()

  constructor(protected readonly agents: StructuredAgentRegistry) {}

  abstract releaseAcquisition(input: { sessionId: string }): Promise<boolean>

  supportsCreate = (location: AgentSessionExecutionLocation, agent: string): boolean => {
    const adapter = this.agents.registration(agent)?.adapter
    return adapter ? (adapter.supportsLocation?.(location) ?? false) : false
  }

  supportsLocation = (location: AgentSessionExecutionLocation): boolean =>
    this.adapters().some((adapter) => adapter.supportsLocation?.(location) ?? false)

  permissionModeRequiresAcquisition = (
    sessionId: string,
    mode: AgentChatPermissionChoice
  ): boolean | undefined =>
    this.liveOwnerOrNull(sessionId)?.permissionModeRequiresAcquisition?.(sessionId, mode)

  runningPermissionMode: NonNullable<Adapter['runningPermissionMode']> = (sessionId) =>
    this.liveOwnerOrNull(sessionId)?.runningPermissionMode?.(sessionId)

  /** Session support may narrow the owner’s declared rewind, never widen it. */
  rewindSupport: NonNullable<Adapter['rewindSupport']> = (sessionId, agent) => {
    const owner = this.capabilityOwner(sessionId, agent)
    if (!owner?.definition.capabilities.rewind) {
      return { supported: false, reason: 'unsupported' }
    }
    return owner.adapter.rewindSupport?.(sessionId) ?? { supported: true }
  }

  backgroundTaskStops: NonNullable<Adapter['backgroundTaskStops']> = (sessionId) =>
    this.liveOwnerOrNull(sessionId)?.backgroundTaskStops?.(sessionId)

  holdsDispatch = (sessionId: string): boolean =>
    this.liveOwnerOrNull(sessionId)?.holdsDispatch?.(sessionId) ?? false

  confirmIdle = (id: string) => this.liveOwnerOrNull(id)?.confirmIdle?.(id)

  liveTurnId = (sessionId: string): string | null | undefined =>
    this.liveOwnerOrNull(sessionId)?.liveTurnId?.(sessionId)

  requiresModelTransitionRestart: NonNullable<Adapter['requiresModelTransitionRestart']> = (
    input
  ) => this.liveOwnerOrNull(input.sessionId)?.requiresModelTransitionRestart?.(input) ?? false

  capturePendingOutput: Adapter['capturePendingOutput'] = (input) =>
    this.liveOwnerOrNull(input.sessionId)?.capturePendingOutput?.(input)

  heldSends = (sessionId: string): ReadonlySet<string> | undefined =>
    this.liveOwnerOrNull(sessionId)?.heldSends?.(sessionId)

  holdsLiveProviderProcess = (sessionId: string, acquisitionGeneration: string): boolean =>
    this.liveOwnerOrNull(sessionId)?.holdsLiveProviderProcess?.(sessionId, acquisitionGeneration) ??
    false

  // A start's owner outlives its route: exit acknowledgment may drop the route while the owner
  // still reads its ending, so both calls reach the adapters by exact generation, not by route.
  startupEnding = (sessionId: string, acquisitionGeneration: string) =>
    this.adapters()
      .map((adapter) => adapter.startupEnding?.(sessionId, acquisitionGeneration))
      .find((ending) => ending !== undefined)

  retireStartup = (sessionId: string, acquisitionGeneration: string): void =>
    this.adapters().forEach((adapter) => adapter.retireStartup?.(sessionId, acquisitionGeneration))

  awaitStoppedRequestEnd = async (sessionId: string, stoppedAt: number) =>
    this.liveOwnerOrNull(sessionId)?.awaitStoppedRequestEnd?.(sessionId, stoppedAt)

  readCommands: NonNullable<Adapter['readCommands']> = (sessionId) =>
    this.liveOwnerOrNull(sessionId)?.readCommands?.(sessionId)

  atRestCommands: StructuredAgentSessionAtRestCommands = {
    read: (record) =>
      this.agents.registration(record.provider)?.adapter.atRestCommands?.read(record),
    snapshot: (record) =>
      this.agents.registration(record.provider)?.adapter.atRestCommands?.snapshot?.(record) ?? {
        commandsPending: false
      },
    settled: async (record, budgetMs, independent) => {
      const source = this.agents.registration(record.provider)?.adapter.atRestCommands
      return source?.settled ? source.settled(record, budgetMs, independent) : source?.read(record)
    },
    onChange: (listener) => {
      const stops = this.adapters().flatMap((adapter) =>
        adapter.atRestCommands ? [adapter.atRestCommands.onChange(listener)] : []
      )
      return () => stops.forEach((stop) => stop())
    }
  }

  canSetOptionWhileIdle: Adapter['canSetOptionWhileIdle'] = (input) =>
    this.liveOwnerOrNull(input.sessionId)?.canSetOptionWhileIdle?.(input) === true
  captureMessageSteeringInputs: Adapter['captureMessageSteeringInputs'] = (input) =>
    this.liveOwnerOrNull(input.sessionId)?.captureMessageSteeringInputs?.(input) ?? {
      kind: 'codex-unavailable'
    }

  projectOptions: Adapter['projectOptions'] = (sessionId, options) =>
    this.liveOwnerOrNull(sessionId)?.projectOptions?.(sessionId, options)

  readOptions = (input: { sessionId: string; fence: number }) => {
    const reader = this.owner(input.sessionId).readOptions
    if (!reader) {
      throw new Error(`structured session ${input.sessionId} does not report options`)
    }
    return reader(input)
  }

  hasOwnedAcquisition = (sessionId: string): boolean => {
    const route = this.routes.get(sessionId)
    return (
      ((route?.state === 'stopped' || route?.state === 'kill-delivered') && !!route.acquisition) ||
      route?.registration.adapter.hasOwnedAcquisition?.(sessionId) === true
    )
  }

  stoppedAcquisition = (
    sessionId: string
  ): StructuredAgentSessionAcquisitionReceipt | undefined => {
    const route = this.routes.get(sessionId)
    return route?.state === 'stopped' || route?.state === 'kill-delivered'
      ? route.acquisition
      : undefined
  }

  protected owner(sessionId: string): Adapter {
    const adapter = this.liveOwnerOrNull(sessionId)
    if (!adapter) {
      throw new Error(`no live structured adapter owns ${sessionId}`)
    }
    return adapter
  }

  protected capabilityOwner(sessionId: string, agent?: string): StructuredAgentRegistration | null {
    const route = this.routes.get(sessionId)
    if (route?.state === 'live') {
      return route.registration
    }
    return agent ? this.agents.registration(agent) : null
  }

  protected liveOwnerOrNull(sessionId: string): Adapter | null {
    const route = this.routes.get(sessionId)
    return route?.state === 'live' ? route.registration.adapter : null
  }

  protected requireAgent(
    identity: Pick<AgentSessionJournalIdentity, 'agent'>
  ): StructuredAgentRegistration {
    const registration = this.agents.registration(identity.agent)
    if (!registration) {
      throw new Error(`structured sessions do not support ${identity.agent}`)
    }
    return registration
  }

  protected adapters(): Adapter[] {
    return this.agents.registrations().map((registration) => registration.adapter)
  }
  closeSession: NonNullable<Adapter['closeSession']> = (...args) =>
    this.stopSession(args[0], (adapter) => adapter.closeSession?.(...args))

  forceCloseSession = (sessionId: string): Promise<boolean> =>
    this.stopSession(sessionId, (adapter) =>
      (adapter.forceCloseSession ?? adapter.closeSession)?.call(adapter, sessionId)
    )

  disposeSession: NonNullable<Adapter['disposeSession']> = (...args) =>
    this.stopSession(args[0], (adapter) =>
      (adapter.disposeSession ?? adapter.closeSession)?.call(adapter, ...args)
    )

  protected async stopSession(
    sessionId: string,
    stop: (adapter: Adapter) => Promise<boolean> | undefined
  ): Promise<boolean> {
    const route = this.routes.get(sessionId)
    if (!route) {
      // Missing routes prove no stop; claiming success would incorrectly release a durable lease.
      return false
    }
    if (route.state === 'acquiring') {
      return this.releaseAcquisition({ sessionId })
    }
    return stopSessionRoute(route, () => stop(route.registration.adapter))
  }
}
