import { withoutPegolottiDatabaseAuthority } from './database-worker/pegolotti-database-authority'
import type { PegolottiSupplierId } from '../../shared/pegolotti'
import type { SupplierPassOperation } from './supplier-invoice-download-cadence'

type DeadlineKind = 'catalogue' | 'resume'
const maxTimerMs = 2 ** 31 - 1
const startedRunGraceMs = 1_000
type Deadline = {
  id: PegolottiSupplierId
  nextRunAt: string
  kind?: DeadlineKind
  operation?: SupplierPassOperation
}

export class SupplierMonitor {
  private timer?: ReturnType<typeof setTimeout>
  private started = false
  private needsRecovery = true
  private failures = 0
  private revision = 0
  private recovery?: Promise<void>

  constructor(
    private readonly recoverCollections: () => Promise<void>,
    private readonly deadlines: () => Promise<Deadline[]>,
    private readonly collect: (
      id: PegolottiSupplierId,
      kind?: DeadlineKind,
      operation?: SupplierPassOperation
    ) => Promise<unknown>
  ) {}

  async start(): Promise<void> {
    if (!this.started) {
      this.started = true
      await this.reschedule()
    }
  }

  stop(): void {
    this.started = false
    this.revision++
    clearTimeout(this.timer)
  }

  requireRecovery(): void {
    this.needsRecovery = true
  }

  async recover(): Promise<void> {
    this.recovery ??= this.recoverCollections()
      .then(() => {
        this.needsRecovery = false
      })
      .finally(() => {
        this.recovery = undefined
      })
    await this.recovery
  }

  reschedule(): Promise<void> {
    this.failures = 0
    return this.schedule()
  }

  schedule(): Promise<void> {
    clearTimeout(this.timer)
    const revision = ++this.revision
    return withoutPegolottiDatabaseAuthority(() =>
      this.scheduleCurrent(revision).catch((error: unknown) => {
        if (revision === this.revision) {
          this.retry(error)
        }
      })
    )
  }

  private async scheduleCurrent(revision: number): Promise<void> {
    if (!this.started) {
      return
    }
    if (this.needsRecovery) {
      await this.recover()
    }
    const deadline = (await this.deadlines())[0]?.nextRunAt
    if (!this.started || revision !== this.revision || !deadline) {
      return
    }
    // Node fires a longer timeout at once, so a far deadline would spin the monitor.
    const delay = Math.min(maxTimerMs, Math.max(1, Date.parse(deadline) - Date.now()))
    this.timer = setTimeout(() => {
      void this.runDue().catch((error: unknown) => this.retry(error))
    }, delay)
    this.timer.unref()
  }

  private async runDue(): Promise<void> {
    const revision = this.revision
    const deadlines = await this.deadlines()
    // Read after the deadlines: a source answering with its own clock must count as due.
    const now = new Date().toISOString()
    if (!this.started || revision !== this.revision) {
      return
    }
    const due = deadlines.filter(({ nextRunAt }) => nextRunAt <= now)
    // A pass can last hours: the other suppliers' deadlines keep running meanwhile.
    const runs = Promise.allSettled(
      due.map(({ id, kind, operation }) => this.collect(id, kind, operation))
    ).then((results) => results.find((result) => result.status === 'rejected'))
    let settled = false
    // Long enough for a started run to show as busy, so it is not started twice.
    const grace = Promise.withResolvers<undefined>()
    const started = setTimeout(() => grace.resolve(undefined), startedRunGraceMs)
    started.unref()
    const failure = await Promise.race([
      runs.finally(() => {
        settled = true
      }),
      grace.promise
    ])
    clearTimeout(started)
    if (failure) {
      throw new Error('Échec du suivi automatique.', { cause: failure.reason })
    }
    if (!settled) {
      // A late failure only reschedules: the deadlines armed meanwhile keep their time.
      void runs.then((late) => {
        if (late && this.started) {
          console.warn('[Pegolotti] Supplier monitoring run failed', late.reason)
          void this.schedule()
        }
      })
    }
    await this.reschedule()
  }

  private retry(error: unknown): void {
    clearTimeout(this.timer)
    console.warn('[Pegolotti] Supplier monitoring schedule unavailable', error)
    if (this.started) {
      // Back off after repeated failures but never stop: deferred work must still resume.
      this.requireRecovery()
      this.failures++
      this.timer = setTimeout(
        () => {
          void this.schedule()
        },
        this.failures <= 3 ? 60_000 : 15 * 60_000
      )
      this.timer.unref()
    }
  }
}
