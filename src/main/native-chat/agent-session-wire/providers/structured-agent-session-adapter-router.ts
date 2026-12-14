import type { StructuredAgentSessionAdapter as Adapter } from './structured-agent-session-adapter'
import type { StructuredAgentSessionAcquisitionReceipt } from '../startup/structured-agent-session-startup-attempt-contract'
import {
  StructuredAgentSessionSharingGuard,
  sharingSignal,
  type AgentSessionSharingPolicy
} from './structured-agent-session-sharing-guard'
import type { StructuredAgentRegistry } from './structured-agent-registry'
import { StructuredAgentSessionRouterState } from './structured-agent-session-router-state'

import {
  acquireSessionRoute,
  releaseSessionRoute
} from './structured-agent-session-acquisition-route'

export class StructuredAgentSessionAdapterRouter
  extends StructuredAgentSessionRouterState
  implements Adapter
{
  private allAdaptersClosed = false
  private closePromise: Promise<void> | null = null
  private readonly sharing: StructuredAgentSessionSharingGuard

  constructor(
    agents: StructuredAgentRegistry,
    private readonly closeAdapters: () => Promise<void>,
    sharing?: AgentSessionSharingPolicy
  ) {
    super(agents)
    this.sharing = new StructuredAgentSessionSharingGuard(
      sharing,
      (id) => this.forceCloseSession(id),
      () => this.stopProviderNaming()
    )
  }

  /** Closure is permanent; late acquisition must never reopen routing to closed adapters. */
  async acquire(input: Parameters<Adapter['acquire']>[0]) {
    if (this.allAdaptersClosed) {
      throw new Error('structured session adapter router is closed')
    }
    const registration = this.requireAgent(input.identity)
    const lease = await this.sharing.acquire({
      ...input.identity,
      ...input.launch,
      options: input.options
    })
    lease.assertCurrent()
    return acquireSessionRoute(
      { ...input, signal: sharingSignal(lease, input.signal) },
      registration,
      this.routes,
      () => this.allAdaptersClosed
    )
  }

  async releaseAcquisition(input: { sessionId: string }): Promise<boolean> {
    return releaseSessionRoute(input, this.routes, () => this.adapters())
  }

  open: Adapter['open'] = async (input) => {
    const lease = await this.liveSharing(input.sessionId)
    return this.owner(input.sessionId).open({
      ...input,
      signal: sharingSignal(lease, input.signal)
    })
  }

  dispatch: Adapter['dispatch'] = async (input) => {
    const lease = await this.liveSharing(input.sessionId)
    return this.owner(input.sessionId).dispatch({
      ...input,
      signal: sharingSignal(lease, input.signal),
      beforeDispatch: async () => {
        lease.assertCurrent()
        await input.beforeDispatch?.()
        await this.liveSharing(input.sessionId)
        lease.assertCurrent()
      },
      isCurrent: () => {
        lease.assertCurrent()
        return input.isCurrent?.() ?? true
      }
    })
  }

  applyPermissionMode: NonNullable<Adapter['applyPermissionMode']> = async (input) => {
    if (this.liveOwnerOrNull(input.sessionId)) {
      await this.liveSharing(input.sessionId)
    }
    await this.liveOwnerOrNull(input.sessionId)?.applyPermissionMode?.(input)
  }

  settlePermissionTransition: NonNullable<Adapter['settlePermissionTransition']> = async (
    input
  ) => {
    if (this.liveOwnerOrNull(input.sessionId)) {
      await this.liveSharing(input.sessionId)
    }
    return this.liveOwnerOrNull(input.sessionId)?.settlePermissionTransition?.(input) ?? true
  }

  approveAutoReviewDenial: NonNullable<Adapter['approveAutoReviewDenial']> = async (input) => {
    await this.liveSharing(input.sessionId)
    return this.owner(input.sessionId).approveAutoReviewDenial?.(input) ?? false
  }

  prepareRewind: NonNullable<Adapter['prepareRewind']> = async (input) => {
    await this.liveSharing(input.sessionId)
    return (
      this.owner(input.sessionId).prepareRewind?.(input) ??
      Promise.resolve({ ok: false, reason: 'unsupported' })
    )
  }

  rewind: NonNullable<Adapter['rewind']> = async (input) => {
    await this.liveSharing(input.sessionId)
    return (
      this.owner(input.sessionId).rewind?.(input) ??
      Promise.resolve({ ok: false, reason: 'unsupported' })
    )
  }

  forkForRewind: NonNullable<Adapter['forkForRewind']> = (input) =>
    this.sharing.independent(
      { agent: input.record.provider, record: input.record },
      () =>
        this.capabilityOwner(
          input.record.sessionId,
          input.record.provider
        )?.adapter.forkForRewind?.(input) ?? Promise.resolve({ ok: false, reason: 'unsupported' })
    )

  /** Routed by the record's agent so a chat at rest still reaches its adapter. */
  nameProviderConversation: NonNullable<Adapter['nameProviderConversation']> = (input) => {
    const owner = () => this.capabilityOwner(input.record.sessionId, input.record.provider)
    // Undefined hands the name to renameProviderSession, as the adapter contract says.
    if (!owner()?.adapter.nameProviderConversation) {
      return undefined
    }
    return this.sharing
      .ownConversation(input.record, () => owner()?.adapter.nameProviderConversation?.(input))
      .then(() => undefined)
  }

  stopProviderNaming = (): void => {
    for (const adapter of this.adapters()) {
      adapter.stopProviderNaming?.()
    }
  }

  // Every adapter, so a session still starting hears it; only one that holds the session acts.
  promptSuggestionInterestChanged = (sessionId: string, wanted: boolean): void => {
    if (wanted) {
      try {
        this.sharing.session(sessionId)
      } catch {
        wanted = false
      }
    }
    for (const adapter of this.adapters()) {
      adapter.promptSuggestionInterestChanged?.(sessionId, wanted)
    }
  }

  renameProviderSession: NonNullable<Adapter['renameProviderSession']> = (input) =>
    this.sharing
      .ownConversation(input.record, () =>
        this.capabilityOwner(
          input.record.sessionId,
          input.record.provider
        )?.adapter.renameProviderSession?.(input)
      )
      .then(() => undefined)

  recoverRewind: NonNullable<Adapter['recoverRewind']> = async (input) => {
    await this.liveSharing(input.sessionId)
    return (
      this.owner(input.sessionId).recoverRewind?.(input) ??
      Promise.resolve({ ok: false, reason: 'unsupported' })
    )
  }

  compact: NonNullable<Adapter['compact']> = async (input) => {
    await this.liveSharing(input.sessionId)
    const compact = this.owner(input.sessionId).compact
    if (!compact) {
      throw new Error('Compaction is unavailable for this provider.')
    }
    return compact(input)
  }

  cancelTurn: Adapter['cancelTurn'] = (input) => this.owner(input.sessionId).cancelTurn(input)

  changeThreadGoal: NonNullable<Adapter['changeThreadGoal']> = async (input) => {
    await this.liveSharing(input.sessionId)
    const change = this.owner(input.sessionId).changeThreadGoal
    if (!change) {
      return { ok: false, rejected: 'Goals are unavailable for this provider.' }
    }
    return change(input)
  }

  stopBackgroundTasks: NonNullable<Adapter['stopBackgroundTasks']> = (input) => {
    const stop = this.owner(input.sessionId).stopBackgroundTasks
    return stop ? stop(input) : Promise.resolve({ cancelled: false })
  }

  routePromptCancel: NonNullable<Adapter['routePromptCancel']> = (input) =>
    this.liveOwnerOrNull(input.sessionId)?.routePromptCancel?.(input)

  dismissPrompt: NonNullable<Adapter['dismissPrompt']> = async (input) =>
    this.owner(input.sessionId).dismissPrompt?.(input)

  answerPrompt: Adapter['answerPrompt'] = async (input) => {
    const lease = await this.liveSharing(input.sessionId)
    return this.owner(input.sessionId).answerPrompt({
      ...input,
      commit: async () => {
        lease.assertCurrent()
        await input.commit()
        lease.assertCurrent()
      }
    })
  }

  setOption: Adapter['setOption'] = async (input) => {
    const lease = await this.liveSharing(input.sessionId)
    return this.owner(input.sessionId).setOption({
      ...input,
      signal: sharingSignal(lease, input.signal)
    })
  }

  generateText: NonNullable<Adapter['generateText']> = (input) => {
    const { adapter } = this.requireAgent(input)
    const generateText = adapter.generateText
    if (!generateText) {
      return Promise.reject(new Error(`${input.agent} cannot run an independent text task`))
    }
    return this.sharing.independent(input, (lease) =>
      generateText.call(adapter, {
        ...input,
        shouldExecute: () => {
          lease.assertCurrent()
          return input.shouldExecute?.() ?? true
        }
      })
    )
  }

  copyConversation: NonNullable<Adapter['copyConversation']> = (input) => {
    const { adapter } = this.requireAgent(input.identity)
    const copyConversation = adapter.copyConversation
    if (!copyConversation) {
      return Promise.reject(new Error(`${input.identity.agent} cannot copy a conversation`))
    }
    return this.sharing.independent(
      { ...input.identity, accountHome: input.accountHome, record: input.record },
      (lease) =>
        copyConversation.call(adapter, { ...input, signal: sharingSignal(lease, input.signal) })
    )
  }

  private liveSharing(sessionId: string) {
    return this.sharing.live(
      sessionId,
      () => this.owner(sessionId).readAiSharingDestination?.(sessionId) ?? Promise.resolve(null)
    )
  }

  async closeAll(): Promise<void> {
    if (this.allAdaptersClosed) {
      return
    }
    if (this.closePromise) {
      return this.closePromise
    }
    this.sharing.stop()
    this.closePromise = (async () => {
      try {
        await this.closeAdapters()
        // Preserve per-session shutdown proof; an empty map cannot distinguish stopped from unseen sessions.
        for (const route of this.routes.values()) {
          route.state = 'stopped'
        }
        this.allAdaptersClosed = true
      } finally {
        this.closePromise = null
      }
    })()
    return this.closePromise
  }

  /** Retain stop receipts until durable ownership is released. */
  acknowledgeSessionRelease = (
    sessionId: string,
    acquisition?: StructuredAgentSessionAcquisitionReceipt
  ): void => {
    if (!acquisition || this.stoppedAcquisition(sessionId) === acquisition) {
      this.routes
        .get(sessionId)
        ?.registration.adapter.acknowledgeSessionRelease?.(sessionId, acquisition)
      this.routes.delete(sessionId)
      this.sharing.release(sessionId)
    }
  }
}
