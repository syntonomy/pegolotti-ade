import { withoutPegolottiDatabaseAuthority } from './database-worker/pegolotti-database-authority'
import type { PegolottiSupplierId } from '../../shared/pegolotti'

type DeadlineKind = 'catalogue' | 'invoices'
type Deadline = { id: PegolottiSupplierId; nextRunAt: string; kind?: DeadlineKind }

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
    private readonly collect: (id: PegolottiSupplierId, kind?: DeadlineKind) => Promise<unknown>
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
    const delay = Math.max(1, Date.parse(deadline) - Date.now())
    this.timer = setTimeout(() => {
      void this.runDue().catch((error: unknown) => this.retry(error))
    }, delay)
    this.timer.unref()
  }

  private async runDue(): Promise<void> {
    const revision = this.revision
    const now = new Date().toISOString()
    const deadlines = await this.deadlines()
    if (!this.started || revision !== this.revision) {
      return
    }
    const due = deadlines.filter(({ nextRunAt }) => nextRunAt <= now)
    const runs = await Promise.allSettled(due.map(({ id, kind }) => this.collect(id, kind)))
    const failure = runs.find((result) => result.status === 'rejected')
    if (failure) {
      throw new Error('Échec du suivi automatique.', { cause: failure.reason })
    }
    await this.reschedule()
  }

  private retry(error: unknown): void {
    clearTimeout(this.timer)
    console.warn('[Pegolotti] Supplier monitoring schedule unavailable', error)
    if (this.started && this.failures < 3) {
      this.requireRecovery()
      this.failures++
      this.timer = setTimeout(() => {
        void this.schedule()
      }, 60_000)
      this.timer.unref()
    }
  }
}
