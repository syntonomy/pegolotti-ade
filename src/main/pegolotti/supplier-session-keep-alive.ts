import type { PegolottiConnectionStatus, PegolottiSupplierId } from '../../shared/pegolotti'
import type { SupplierAdapter } from './supplier-adapter'

const MIN_DELAY_MS = 10 * 60_000
const JITTER_MS = 5 * 60_000
const MAX_DELAY_MS = 60 * 60_000

type SupplierSessionKeepAliveOptions = {
  suppliers: () => readonly SupplierAdapter[]
  status: (id: PegolottiSupplierId) => PegolottiConnectionStatus | undefined
  verify: (supplier: SupplierAdapter) => Promise<unknown>
  busy: (id: PegolottiSupplierId) => boolean
  // A session lost during a read is signed in again from here, since no scheduled read may follow soon.
  awaitsSignIn: (id: PegolottiSupplierId) => boolean
  random?: () => number
}

/**
 * Portals drop idle sessions after a while, so a light account read every 10-15 minutes keeps
 * connected suppliers signed in while the app is open. One self-rescheduling timer, never an
 * interval: it backs off on transport errors and stops once nothing is left to keep warm.
 */
export class SupplierSessionKeepAlive {
  private timer: ReturnType<typeof setTimeout> | null = null
  private revision = 0
  private running = false
  // A connection made during a tick must not cut it short; the tick re-arms itself.
  private ticking = false
  private failures = 0
  // Suppliers whose last keep-alive read failed without losing the login: retried with backoff.
  private readonly retrying = new Set<PegolottiSupplierId>()

  constructor(private readonly options: SupplierSessionKeepAliveOptions) {}

  start(): void {
    this.running = true
    this.wake()
  }

  stop(): void {
    this.running = false
    this.revision++
    this.ticking = false
    this.failures = 0
    this.retrying.clear()
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }

  /** Arms the next read unless one is already due. */
  wake(): void {
    if (
      !this.running ||
      this.timer ||
      this.ticking ||
      process.env.ORCA_E2E_DISABLE_SUPPLIER_KEEP_ALIVE === '1'
    ) {
      return
    }
    const revision = ++this.revision
    const jittered = MIN_DELAY_MS + (this.options.random ?? Math.random)() * JITTER_MS
    const delay = Math.min(jittered * 2 ** this.failures, MAX_DELAY_MS)
    this.timer = setTimeout(() => {
      this.timer = null
      this.ticking = true
      void this.tick(revision).finally(() => {
        if (revision === this.revision) {
          this.ticking = false
          if (this.candidates().length > 0) {
            this.wake()
          }
        }
      })
    }, delay)
    this.timer.unref?.()
  }

  private candidates(): SupplierAdapter[] {
    const { suppliers, status } = this.options
    return suppliers().filter((supplier) => {
      const current = status(supplier.id)
      return (
        !supplier.connectorArchived &&
        supplier.verifyAccount !== undefined &&
        supplier.usesNativeSession?.() === true &&
        (current === 'connected' ||
          (current === 'failed' && this.retrying.has(supplier.id)) ||
          (current === 'needs_login' && this.options.awaitsSignIn(supplier.id)))
      )
    })
  }

  private async tick(revision: number): Promise<void> {
    let failed = false
    for (const supplier of this.candidates()) {
      if (revision !== this.revision) {
        return
      }
      if (this.options.busy(supplier.id)) {
        continue
      }
      try {
        await this.options.verify(supplier)
        this.retrying.delete(supplier.id)
      } catch {
        // A lost login is the automatic sign-in's business; only a transport error is retried here.
        if (this.options.status(supplier.id) === 'failed') {
          this.retrying.add(supplier.id)
          failed = true
        } else {
          this.retrying.delete(supplier.id)
        }
      }
    }
    if (revision === this.revision) {
      this.failures = failed ? Math.min(this.failures + 1, 3) : 0
    }
  }
}
