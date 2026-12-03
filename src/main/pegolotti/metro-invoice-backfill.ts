import { MetroInvoiceBackfillState } from './metro-invoice-backfill-state'
import { backfillPacing, firstBackfillAcceleration } from './metro-invoice-backfill-pacing'
import type { AwaitableDatabaseMethods } from './database-worker/pegolotti-database-protocol'
import { withoutPegolottiDatabaseAuthority } from './database-worker/pegolotti-database-authority'
import { randomUUID } from 'node:crypto'
import type { PegolottiSupplierId } from '../../shared/pegolotti'
import type {
  MetroBackfillInterval,
  PegolottiMetroInvoiceBackfill
} from '../../shared/pegolotti-metro-invoice-backfill'
import type { SupplierDatabaseRemote } from './database-worker/supplier-storage-client'
import type { SupplierInvoiceBackfillResult } from './supplier-collection'
import type { SupplierInvoiceDownloads } from './supplier-invoice-downloads'

type State = PegolottiMetroInvoiceBackfill
type Gate = ReturnType<SupplierInvoiceDownloads['readMetroBackfill']>
type CollectionResult = { outcome: SupplierInvoiceBackfillResult; downloaded: number }
const temporaryDelayMs = 5 * 60_000
const maxConsecutiveFailures = 3

export class MetroInvoiceBackfill {
  readonly ready: Promise<void>
  private readonly state: MetroInvoiceBackfillState
  private enabled = false
  private running = false
  private timer?: ReturnType<typeof setTimeout>

  constructor(
    store: AwaitableDatabaseMethods<SupplierDatabaseRemote<'metroInvoiceBackfill'>>,
    private readonly gate: (intervalSeconds: MetroBackfillInterval) => Gate,
    private readonly canStart: () => boolean | Promise<boolean>,
    private readonly collect: (
      jobId: string,
      intervalSeconds: MetroBackfillInterval
    ) => Promise<CollectionResult | null>,
    private readonly onChange?: () => void
  ) {
    this.state = new MetroInvoiceBackfillState(store, this.onChange)
    this.ready = this.state.ready
  }

  readonly read = (): State | null => this.state.read()

  readonly isActive = (id: PegolottiSupplierId): boolean =>
    id === 'metro' && this.read()?.status === 'running'

  start(): Promise<State> {
    return this.state.command(() => this.startCurrent())
  }

  private async startCurrent(): Promise<State> {
    await this.ready
    if (!(await this.canStart())) {
      throw new Error('Le rattrapage exige une connexion METRO déjà associée à ce profil.')
    }
    const previous = this.read()
    if (previous?.status === 'running') {
      const active = await this.restorePacing(previous)
      this.schedule()
      return active
    }
    const now = new Date().toISOString()
    const pacing = backfillPacing(0)
    const state: State = {
      jobId: randomUUID(),
      status: 'running',
      startedAt: now,
      updatedAt: now,
      finishedAt: null,
      nextRunAt: (await this.gate(pacing.intervalSeconds)).nextDownloadAt ?? now,
      expected: null,
      saved: null,
      remaining: null,
      unavailable: null,
      downloaded: 0,
      reason: null,
      httpStatus: null,
      consecutiveFailures: 0,
      ...pacing
    }
    await this.state.start(state)
    this.schedule()
    return state
  }

  cancel(): Promise<State | null> {
    return this.state.command(() => this.cancelCurrent())
  }

  private async cancelCurrent(): Promise<State | null> {
    await this.ready
    const state = this.read()
    if (state?.status !== 'running') {
      return state
    }
    const cancelled = finish(state, 'cancelled')
    const recorded = await this.record(cancelled)
    clearTimeout(this.timer)
    return recorded
  }

  async activate(): Promise<void> {
    if (!this.enabled) {
      this.enabled = true
      await withoutPegolottiDatabaseAuthority(() =>
        this.ready.then(async () => {
          if (!this.enabled) {
            return
          }
          const state = this.read()
          if (state?.status === 'running') {
            await this.restorePacing(state)
          }
          this.schedule()
        })
      ).catch(() => this.retryStorage())
    }
  }

  stop(): void {
    this.enabled = false
    clearTimeout(this.timer)
  }

  private async restorePacing(state: State): Promise<State> {
    if (state.consecutiveSuccesses !== undefined) {
      return state
    }
    const healthy = !state.consecutiveFailures && !state.reason && !state.httpStatus
    const seed = healthy ? Math.min(firstBackfillAcceleration, state.downloaded) : 0
    return this.record({ ...state, ...backfillPacing(seed) })
  }

  private record(state: State): Promise<State> {
    return this.state.record(state)
  }

  private schedule(): void {
    clearTimeout(this.timer)
    if (!this.enabled || this.running) {
      return
    }
    const state = this.read()
    if (!state || state.status !== 'running') {
      return
    }
    const deadline = state.nextRunAt ? Date.parse(state.nextRunAt) : Date.now()
    this.timer = setTimeout(
      () => {
        void this.tick().catch(() => this.retryStorage())
      },
      Math.max(1, Math.min(2_147_000_000, deadline - Date.now()))
    )
    this.timer.unref()
  }

  private retryStorage(): void {
    if (this.enabled) {
      clearTimeout(this.timer)
      this.timer = setTimeout(() => {
        void this.tick().catch(() => this.retryStorage())
      }, 60_000)
      this.timer.unref()
    }
  }

  private async tick(): Promise<void> {
    const state = this.read()
    if (!this.enabled || this.running || state?.status !== 'running') {
      return
    }
    this.running = true
    try {
      const intervalSeconds = state.intervalSeconds ?? 18
      const gate = await this.gate(intervalSeconds)
      const next = gate.nextDownloadAt
      if (next && Date.parse(next) > Date.now()) {
        await this.record({ ...state, nextRunAt: next })
        return
      }
      const result = await this.collect(state.jobId, intervalSeconds)
      const current = this.read()
      if (this.enabled && current?.jobId === state.jobId && current.status === 'running') {
        await this.record(
          result
            ? await this.afterCollection(current, result)
            : { ...current, nextRunAt: new Date(Date.now() + 5000).toISOString() }
        )
      }
    } finally {
      this.running = false
      this.schedule()
    }
  }

  private async afterCollection(
    state: State,
    { outcome, downloaded }: CollectionResult
  ): Promise<State> {
    if (outcome.kind === 'failed') {
      const { code, httpStatus, retryAt } = outcome.failure
      if (httpStatus === 403 || httpStatus === 429) {
        return finish({ ...state, httpStatus }, 'blocked', 'portal-restricted')
      }
      if (code === 'temporary-unavailable' || code === 'pagination-inconsistent') {
        return this.retryTemporary({ ...state, httpStatus: httpStatus ?? null }, retryAt)
      }
      const reason =
        code === 'login-required'
          ? code
          : code === 'incompatible-response'
            ? 'incompatible-response'
            : 'internal-error'
      return finish(state, 'blocked', reason)
    }
    const { status, httpStatus, expected, saved, remaining, unavailable } = outcome.progress
    const next = {
      ...state,
      expected,
      saved,
      remaining,
      unavailable,
      downloaded: state.downloaded + downloaded,
      httpStatus: httpStatus ?? null,
      reason: null
    }
    if (status === 'complete' && remaining === 0) {
      return finish({ ...next, consecutiveFailures: 0 }, 'complete')
    }
    if (status === 'restricted') {
      return finish(next, 'blocked', 'portal-restricted')
    }
    if (status === 'temporary') {
      return this.retryTemporary(next)
    }
    if (status === 'unavailable') {
      return finish(next, 'unavailable', 'only-unavailable')
    }
    const stalled =
      status === 'ready' && downloaded === 0 && unavailable <= (state.unavailable ?? 0)
    const failures = stalled ? state.consecutiveFailures + 1 : 0
    if (failures >= maxConsecutiveFailures) {
      return finish({ ...next, consecutiveFailures: failures }, 'blocked', 'no-progress')
    }
    const previousSuccesses = state.consecutiveSuccesses ?? 0
    const successes = downloaded > 0 || status === 'deferred' ? previousSuccesses + downloaded : 0
    const pacing = backfillPacing(successes)
    return {
      ...next,
      ...pacing,
      consecutiveFailures: failures,
      nextRunAt:
        (await this.gate(pacing.intervalSeconds)).nextDownloadAt ??
        new Date(Date.now() + 1000).toISOString()
    }
  }

  private async retryTemporary(state: State, retryAt?: string): Promise<State> {
    const failures = state.consecutiveFailures + 1
    const pacing = backfillPacing(0)
    const next: State = {
      ...state,
      ...pacing,
      consecutiveFailures: failures,
      reason: 'temporary-unavailable'
    }
    if (failures >= maxConsecutiveFailures) {
      return finish(next, 'blocked', next.reason)
    }
    return {
      ...next,
      nextRunAt:
        [retryAt, (await this.gate(pacing.intervalSeconds)).portalPauseUntil]
          .filter((deadline): deadline is string => Boolean(deadline))
          .sort()
          .at(-1) ?? new Date(Date.now() + temporaryDelayMs).toISOString()
    }
  }
}

function finish(state: State, status: State['status'], reason: State['reason'] = null): State {
  return { ...state, status, reason, finishedAt: new Date().toISOString(), nextRunAt: null }
}
