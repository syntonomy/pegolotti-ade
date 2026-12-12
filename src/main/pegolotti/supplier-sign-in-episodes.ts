import type { PegolottiConnectionStatus, PegolottiSupplierId } from '../../shared/pegolotti'
import { SupplierLoginRequired, type SupplierAdapter } from './supplier-adapter'
import type { SupplierAutomaticLoginOutcome } from './supplier-portal-automatic-login'

const MIN_ATTEMPT_SPACING_MS = 15 * 60_000

type SignInEpisode = { since: number; attempted: boolean }

/** Bounds automatic sign-in to one attempt per expired-session episode, 15 min apart, so a portal never locks the account. */
export class SupplierSignInEpisodes {
  private readonly episodes = new Map<PegolottiSupplierId, SignInEpisode>()
  private readonly lastAttemptAt = new Map<PegolottiSupplierId, number>()
  private readonly pending = new Map<PegolottiSupplierId, Promise<unknown>>()

  constructor(private readonly now: () => number = Date.now) {}

  /** An episode opens when a connected session expires, or when a restored one cannot be read. */
  observe(
    id: PegolottiSupplierId,
    previous: PegolottiConnectionStatus | undefined,
    next: PegolottiConnectionStatus
  ): void {
    if (next === 'connected') {
      this.episodes.delete(id)
    } else if (next === 'needs_login' && previous === 'connected') {
      this.open(id)
    }
  }

  close(id: PegolottiSupplierId): void {
    this.episodes.delete(id)
  }

  /** Set while the session expired and Pegolotti could not sign in again by itself. */
  notice(
    id: PegolottiSupplierId,
    status: PegolottiConnectionStatus | undefined
  ): { since: number } | null {
    const episode = this.episodes.get(id)
    return episode && status === 'needs_login' && !this.pending.has(id)
      ? { since: episode.since }
      : null
  }

  /** Rethrows `error` unless it is a login loss and an allowed attempt signed in again. */
  async signInAgain(
    supplier: SupplierAdapter,
    error: unknown,
    opensEpisode: boolean
  ): Promise<void> {
    if (!(error instanceof SupplierLoginRequired)) {
      throw error
    }
    if (opensEpisode) {
      this.open(supplier.id)
    }
    if (!(await this.attempt(supplier))) {
      throw error
    }
  }

  private open(id: PegolottiSupplierId): void {
    if (!this.episodes.has(id)) {
      this.episodes.set(id, { since: this.now(), attempted: false })
    }
  }

  /** New credentials may succeed where the previous ones could not; the spacing still applies. */
  allowAnotherAttempt(id: PegolottiSupplierId): void {
    const episode = this.episodes.get(id)
    if (episode) {
      episode.attempted = false
    }
  }

  /** Pending only while an automatic attempt runs. */
  settled(id: PegolottiSupplierId): Promise<void> | undefined {
    return this.pending.get(id)?.then(() => undefined)
  }

  private async attempt(supplier: SupplierAdapter): Promise<boolean> {
    const { id, signInAutomatically } = supplier
    const episode = this.episodes.get(id)
    const last = this.lastAttemptAt.get(id)
    if (
      !signInAutomatically ||
      !episode ||
      episode.attempted ||
      this.pending.has(id) ||
      (last !== undefined && this.now() - last < MIN_ATTEMPT_SPACING_MS)
    ) {
      return false
    }
    episode.attempted = true
    const running = signInAutomatically().catch((): SupplierAutomaticLoginOutcome => 'failed')
    this.pending.set(id, running)
    try {
      const outcome = await running
      if (outcome === 'busy') {
        episode.attempted = false
      } else if (outcome !== 'no_credentials' && outcome !== 'unsupported') {
        this.lastAttemptAt.set(id, this.now())
      }
      return outcome === 'signed_in' || outcome === 'submitted'
    } finally {
      this.pending.delete(id)
    }
  }
}
