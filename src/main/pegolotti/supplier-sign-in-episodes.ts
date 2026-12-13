import type { PegolottiConnectionStatus, PegolottiSupplierId } from '../../shared/pegolotti'
import { SupplierLoginRequired, type SupplierAdapter } from './supplier-adapter'
import type { SupplierAutomaticLoginOutcome } from './supplier-portal-automatic-login'

type SupplierSignInConnection = {
  hasOpenPortal: (id: PegolottiSupplierId) => boolean
  status: (id: PegolottiSupplierId) => PegolottiConnectionStatus | undefined
  set: (id: PegolottiSupplierId, status: PegolottiConnectionStatus) => void
}

const MIN_ATTEMPT_SPACING_MS = 15 * 60_000

// `concluded`: an automatic attempt ran or could not run, so the owner may be told to reconnect.
type SignInEpisode = { since: number; attempted: boolean; concluded: boolean }

/** Bounds automatic sign-in to one attempt per expired-session episode, 15 min apart, so a portal never locks the account. */
export class SupplierSignInEpisodes {
  private readonly episodes = new Map<PegolottiSupplierId, SignInEpisode>()
  private readonly lastAttemptAt = new Map<PegolottiSupplierId, number>()
  private readonly pending = new Map<PegolottiSupplierId, Promise<unknown>>()

  private readonly manualTries = new Map<PegolottiSupplierId, Promise<boolean>>()

  constructor(
    private readonly connection: SupplierSignInConnection,
    private readonly now: () => number = Date.now
  ) {}

  // A manual login window owns the portal, even before it is shown.
  private manualLoginOpen(id: PegolottiSupplierId): boolean {
    return this.connection.hasOpenPortal(id)
  }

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
    return episode?.concluded && status === 'needs_login' && !this.pending.has(id)
      ? { since: episode.since }
      : null
  }

  /** An episode opened by a failed read still owes its automatic attempt. */
  awaitsAttempt(id: PegolottiSupplierId): boolean {
    return this.episodes.get(id)?.concluded === false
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
    if ((await this.attempt(supplier)) !== 'signed_in') {
      throw error
    }
  }

  private open(id: PegolottiSupplierId): void {
    if (!this.episodes.has(id)) {
      this.episodes.set(id, { since: this.now(), attempted: false, concluded: false })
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

  /** Gives saved credentials one hidden try; a second Connect click joins it instead of opening a window over it. */
  beforeManualLogin(supplier: SupplierAdapter): Promise<boolean> {
    const { id } = supplier
    const running = this.manualTries.get(id)
    if (running) {
      return running
    }
    const trying = this.tryBeforeManualLogin(supplier).finally(() => this.manualTries.delete(id))
    this.manualTries.set(id, trying)
    return trying
  }

  // Waits for a running attempt, then tries once under the same spacing.
  private async tryBeforeManualLogin(supplier: SupplierAdapter): Promise<boolean> {
    const { id } = supplier
    await this.settled(id)
    if (
      this.connection.status(id) === 'connected' ||
      this.pending.has(id) ||
      this.manualLoginOpen(id) ||
      !this.spaced(supplier)
    ) {
      return false
    }
    this.connection.set(id, 'checking')
    const outcome = await this.run(supplier)
    return outcome === 'signed_in' || outcome === 'submitted'
  }

  private spaced({ id, signInAutomatically }: SupplierAdapter): boolean {
    const last = this.lastAttemptAt.get(id)
    return (
      Boolean(signInAutomatically) &&
      (last === undefined || this.now() - last >= MIN_ATTEMPT_SPACING_MS)
    )
  }

  private async run({ id, signInAutomatically }: SupplierAdapter) {
    const running = (signInAutomatically?.() ?? Promise.resolve('unsupported' as const)).catch(
      (): SupplierAutomaticLoginOutcome => 'failed'
    )
    this.pending.set(id, running)
    try {
      const outcome = await running
      if (outcome !== 'no_credentials' && outcome !== 'unsupported' && outcome !== 'busy') {
        this.lastAttemptAt.set(id, this.now())
      }
      return outcome
    } finally {
      this.pending.delete(id)
    }
  }

  // `deferred`: another login holds the portal, so this episode keeps its attempt.
  private async attempt(supplier: SupplierAdapter): Promise<'signed_in' | 'declined' | 'deferred'> {
    const { id } = supplier
    const episode = this.episodes.get(id)
    if (!episode) {
      return 'declined'
    }
    if (this.pending.has(id) || this.manualLoginOpen(id)) {
      return 'deferred'
    }
    if (episode.attempted || !this.spaced(supplier)) {
      episode.concluded = true
      return 'declined'
    }
    episode.attempted = true
    const outcome = await this.run(supplier)
    if (outcome === 'busy') {
      episode.attempted = false
      return 'deferred'
    }
    episode.concluded = true
    return outcome === 'signed_in' || outcome === 'submitted' ? 'signed_in' : 'declined'
  }
}
