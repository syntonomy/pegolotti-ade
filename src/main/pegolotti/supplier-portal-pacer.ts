import { parseRetryAfterHeaderMs } from '../../shared/network/retry-after-header'
import { SupplierPortalPacingPause, SupplierPortalTransportError } from './supplier-failure-log'
import {
  pauseSupplierPortalPass as pause,
  sleepSupplierPortalWait as sleep,
  SupplierPortalAccountCheckDeferred,
  supplierPortalAccountChecks as accountChecks,
  supplierPortalDocumentReads as documentReads,
  supplierPortalPasses as passes,
  supplierPortalWaitMemories as waitMemories,
  supplierPortalWaitObservers as waitObservers,
  type SupplierPortalPassState as Pass
} from './supplier-portal-pass'
import { authorizeSupplierPortalReadAttempt } from './supplier-portal-read-attempt'

export const supplierDocumentGapMs = 5_000
// Pages keep their callers' own spacing until the portal pushes back.
const pageSlowdownGapMs = 250
// Good answers needed before pages run unspaced again after a pushback.
const pageFloorAnswers = 50
const pushbackBackoffMs = 1_000
const maxMultiplier = 16
const recoveryStreak = 10
const recoveryFactor = 0.75
// Matches the attempts recorded in transport diagnostics.
const maxAttempts = 3
const maxInlineWaitMs = 5 * 60_000
// Owner actions outside a read pass (cart, checkout) wait at most this long, never behind another caller.
const maxInteractiveWaitMs = 5_000
const maxConsecutivePushbacks = 8
const pauseRetryMs = 15 * 60_000
const maxPauseMs = 24 * 60 * 60_000
const slowResponseMs = 5_000
// Long waits wake up to re-check that the run still owns the database.
const waitSliceMs = 15_000
// Safety bounds against runaway loops, not throttles: a healthy pass never reaches them.
const maxPassRequests = 200_000
const maxPassMs = 12 * 60 * 60_000

type Kind = 'page' | 'document'

function isPushbackStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || (status >= 500 && status < 600)
}

// Spaces one supplier's portal requests, slows down when the portal pushes back and recovers after good answers.
export class SupplierPortalPacer {
  private multiplier = 1
  private goodStreak = 0
  private pushbacks = 0
  private pageFloor = 0
  // The portal's own wait, kept whole so later passes and owner actions honour it too.
  private blockedUntil = 0
  private readonly nextAt = { page: 0, document: 0 }
  private readonly latencies: number[] = []

  constructor(
    private readonly lifetime: AbortSignal,
    private readonly deadline?: number
  ) {}

  request(read: () => Promise<Response>, retryable: boolean): Promise<Response> {
    return this.noteInterruption(() => this.attempts(read, retryable))
  }

  // Rendered pages load in a hidden window: they keep the same spacing and pass bounds.
  paced<T>(work: () => Promise<T>): Promise<T> {
    return this.noteInterruption(async () => {
      const pass = passes.getStore()
      this.enter(pass, false)
      await this.slot('page', undefined, pass, false)
      authorizeSupplierPortalReadAttempt(false)
      const result = await work()
      // A hidden window's load time says little about the portal: it never slows HTTP pages.
      this.record(false, 200, undefined, 'page', undefined, Date.now())
      return result
    })
  }

  private async noteInterruption<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work()
    } catch (error) {
      const pass = passes.getStore()
      if (pass && this.lifetime.aborted) {
        pass.interrupted = true
      }
      throw error
    }
  }

  private async attempts(read: () => Promise<Response>, retryable: boolean): Promise<Response> {
    const documentGap = documentReads.getStore()
    const kind: Kind = documentGap === undefined ? 'page' : 'document'
    const pass = passes.getStore()
    const accountCheck = Boolean(pass && accountChecks.getStore())
    const startedAt = Date.now()
    for (let attempt = 1; ; attempt++) {
      this.enter(pass, accountCheck)
      await this.slot(kind, documentGap, pass, accountCheck)
      authorizeSupplierPortalReadAttempt(retryable && attempt > 1)
      let response: Response | undefined
      let failure: unknown
      const began = Date.now()
      try {
        response = await read()
      } catch (error) {
        if (
          !(error instanceof SupplierPortalTransportError) ||
          error.transport?.retryable === false
        ) {
          throw error
        }
        failure = retryable
          ? new SupplierPortalTransportError(
              error.message,
              error.transport && {
                ...error.transport,
                attempts: attempt,
                elapsedMs: Date.now() - startedAt
              }
            )
          : error
      }
      const finished = Date.now()
      const status = response?.status
      // A redirect to an error page is still the portal pushing back, only never replayed.
      const pushback = status === undefined || isPushbackStatus(status)
      const retryAfter =
        response && response.status >= 400
          ? parseRetryAfterHeaderMs(
              response.headers.get('retry-after'),
              Number.MAX_SAFE_INTEGER,
              finished
            )
          : null
      this.record(pushback, status, finished - began, kind, documentGap, finished)
      if (retryAfter !== null) {
        const until = finished + Math.min(retryAfter, maxPauseMs)
        this.blockedUntil = Math.max(this.blockedUntil, until)
        const memory = waitMemories.getStore()
        if (memory && until > memory.until) {
          memory.until = until
          memory.record(until)
        }
      }
      if (!pushback) {
        // A refused document is tried again later in a resumed pass rather than given up.
        if (status === 403 && kind === 'document' && pass && this.deadline === undefined) {
          pass.resumeAfter = Math.max(pass.resumeAfter ?? 0, finished + pauseRetryMs)
        }
        return response!
      }
      if (accountCheck) {
        const retryAt = Math.max(this.blockedUntil, finished + pushbackBackoffMs * this.multiplier)
        throw new SupplierPortalAccountCheckDeferred(new Date(retryAt).toISOString())
      }
      const pausing = Boolean(pass) && this.deadline === undefined
      const longWait = retryAfter !== null && retryAfter > maxInlineWaitMs
      const busy = status === 429 || status === 503
      if (
        pass &&
        pausing &&
        (longWait ||
          this.pushbacks > maxConsecutivePushbacks ||
          (retryable && attempt >= maxAttempts && busy))
      ) {
        pause(pass, longWait ? retryAfter : pauseRetryMs, finished)
      }
      const wait = Math.max(retryAfter ?? 0, pushbackBackoffMs * this.multiplier)
      if (
        !retryable ||
        response?.redirected ||
        attempt >= maxAttempts ||
        longWait ||
        (!pass && wait > maxInteractiveWaitMs) ||
        (this.deadline !== undefined && finished + wait >= this.deadline)
      ) {
        // The caller gives up on this read: the pass resumes it once the portal's wait ends.
        if (pass && pausing) {
          pass.resumeAfter = Math.max(
            pass.resumeAfter ?? 0,
            finished + Math.min(maxPauseMs, Math.max(retryAfter ?? 0, pauseRetryMs))
          )
        }
        if (response) {
          return response
        }
        throw failure
      }
      this.blockedUntil = Math.max(this.blockedUntil, finished + wait)
    }
  }

  private enter(pass: Pass | undefined, accountCheck: boolean): void {
    this.lifetime.throwIfAborted()
    pass?.signal?.throwIfAborted()
    if (!pass || accountCheck) {
      return
    }
    if (pass.pausedUntil !== null) {
      throw new SupplierPortalPacingPause(new Date(pass.pausedUntil).toISOString())
    }
    if (++pass.requests > maxPassRequests || Date.now() - pass.startedAt > maxPassMs) {
      pause(pass, pauseRetryMs, Date.now())
    }
  }

  // Each caller reserves its own send time, so none waits behind another caller's sleep.
  private async slot(
    kind: Kind,
    documentGap: number | undefined,
    pass: Pass | undefined,
    accountCheck: boolean
  ): Promise<void> {
    authorizeSupplierPortalReadAttempt(false)
    const now = Date.now()
    // A wait stored before a restart holds this session's first requests too.
    const stored = waitMemories.getStore()?.until ?? 0
    if (stored > now) {
      this.blockedUntil = Math.max(this.blockedUntil, Math.min(stored, now + maxPauseMs))
    }
    const portalWait = this.portalWait(pass, accountCheck, now)
    const sendAt =
      now + Math.max(portalWait, Math.min(this.nextAt[kind] - now, this.allowed(pass, now)))
    // Reserved before sending, so the next caller is spaced even while this one is in flight.
    this.nextAt[kind] = Math.max(this.nextAt[kind], sendAt + this.gap(kind, documentGap))
    await this.wait(sendAt - now, pass)
    authorizeSupplierPortalReadAttempt(false)
    // Another caller may have met a portal wait meanwhile: it holds this request too.
    for (let wait = this.portalWait(pass, accountCheck, Date.now()); wait > 0;) {
      await this.wait(wait, pass)
      authorizeSupplierPortalReadAttempt(false)
      wait = this.portalWait(pass, accountCheck, Date.now())
    }
  }

  private allowed(pass: Pass | undefined, now: number): number {
    return Math.min(
      pass ? maxInlineWaitMs : maxInteractiveWaitMs,
      this.deadline === undefined ? Number.POSITIVE_INFINITY : this.deadline - now
    )
  }

  // The portal's remaining wait, or a pause when it is longer than this caller may wait inline.
  // A background pass's own resume date holds only that pass, never the shared pacer.
  private portalWait(pass: Pass | undefined, accountCheck: boolean, now: number): number {
    const until = Math.max(this.blockedUntil, waitMemories.getStore()?.passUntil ?? 0)
    const wait = until - now
    if (wait <= 0 || wait <= this.allowed(pass, now)) {
      return Math.max(0, wait)
    }
    const retryAt = new Date(until).toISOString()
    if (accountCheck) {
      throw new SupplierPortalAccountCheckDeferred(retryAt)
    }
    if (pass && this.deadline === undefined) {
      pause(pass, wait, now)
    }
    throw new SupplierPortalPacingPause(retryAt)
  }

  private gap(kind: Kind, documentGap = supplierDocumentGapMs): number {
    return kind === 'document'
      ? documentGap * this.multiplier
      : this.multiplier > 1 || this.pageFloor > 0
        ? pageSlowdownGapMs * this.multiplier
        : 0
  }

  private record(
    pushback: boolean,
    status: number | undefined,
    latency: number | undefined,
    kind: Kind,
    documentGap: number | undefined,
    finished: number
  ): void {
    this.update(pushback, status, latency, kind)
    this.nextAt[kind] = Math.max(this.nextAt[kind], finished + this.gap(kind, documentGap))
  }

  private update(
    pushback: boolean,
    status: number | undefined,
    latency: number | undefined,
    kind: Kind
  ) {
    if (pushback || status === 403) {
      this.multiplier = Math.min(maxMultiplier, this.multiplier * 2)
      this.goodStreak = 0
      this.pushbacks += Number(pushback)
      this.pageFloor = pageFloorAnswers
      return
    }
    this.pushbacks = 0
    this.pageFloor = Math.max(0, this.pageFloor - 1)
    const median = [...this.latencies].sort((a, b) => a - b)[this.latencies.length >> 1]
    if (kind === 'page' && latency !== undefined) {
      this.latencies.push(latency)
      if (this.latencies.length > 10) {
        this.latencies.shift()
      }
    }
    if (
      kind === 'page' &&
      median !== undefined &&
      latency !== undefined &&
      latency > slowResponseMs &&
      latency > 2 * median
    ) {
      this.multiplier = Math.min(maxMultiplier, this.multiplier * 1.5)
      this.goodStreak = 0
    } else if (++this.goodStreak >= recoveryStreak) {
      this.multiplier = Math.max(1, this.multiplier * recoveryFactor)
      this.goodStreak = 0
    }
  }

  private async wait(ms: number, pass: Pass | undefined): Promise<void> {
    const remaining = this.deadline === undefined ? ms : Math.min(ms, this.deadline - Date.now())
    let waitMs = Math.min(remaining, maxInlineWaitMs)
    if (waitMs <= 0) {
      return
    }
    // Reported before sleeping, so a sandbox deadline is extended before it could fire.
    waitObservers.getStore()?.(waitMs)
    while (waitMs > 0) {
      const slice = Math.min(waitMs, waitSliceMs)
      await sleep(slice, this.lifetime, pass?.signal)
      waitMs -= slice
      authorizeSupplierPortalReadAttempt(false)
    }
  }
}
