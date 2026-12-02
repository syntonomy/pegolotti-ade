import type { PegolottiSupplierId } from '../../shared/pegolotti'

type Deadline = { id: PegolottiSupplierId; nextRunAt: string }

export class SupplierMonitor {
  private timer?: ReturnType<typeof setTimeout>
  private started = false
  private needsRecovery = true
  private failures = 0

  constructor(
    private readonly recoverCollections: () => void,
    private readonly deadlines: () => Deadline[],
    private readonly collect: (id: PegolottiSupplierId) => Promise<unknown>
  ) {}

  start(): void {
    if (!this.started) {
      this.started = true
      this.reschedule()
    }
  }

  stop(): void {
    this.started = false
    clearTimeout(this.timer)
  }

  requireRecovery(): void {
    this.needsRecovery = true
  }

  recover(): void {
    this.recoverCollections()
    this.needsRecovery = false
  }

  reschedule(): void {
    this.failures = 0
    this.schedule()
  }

  schedule(): void {
    clearTimeout(this.timer)
    if (!this.started) {
      return
    }
    try {
      if (this.needsRecovery) {
        this.recover()
      }
      const deadline = this.deadlines()[0]?.nextRunAt
      if (deadline) {
        const delay = Math.max(1, Date.parse(deadline) - Date.now())
        this.timer = setTimeout(() => {
          void this.runDue().catch((error: unknown) => this.retry(error))
        }, delay)
        this.timer.unref()
      }
    } catch (error) {
      this.retry(error)
    }
  }

  private async runDue(): Promise<void> {
    const now = new Date().toISOString()
    const due = this.deadlines().filter(({ nextRunAt }) => nextRunAt <= now)
    const runs = await Promise.allSettled(due.map(({ id }) => this.collect(id)))
    const failure = runs.find((result) => result.status === 'rejected')
    if (failure) {
      throw new Error('Échec du suivi automatique.', { cause: failure.reason })
    }
    this.reschedule()
  }

  private retry(error: unknown): void {
    clearTimeout(this.timer)
    console.warn('[Pegolotti] Supplier monitoring schedule unavailable', error)
    if (this.started && this.failures < 3) {
      this.requireRecovery()
      this.failures += 1
      this.timer = setTimeout(() => this.schedule(), 60_000)
      this.timer.unref()
    }
  }
}
