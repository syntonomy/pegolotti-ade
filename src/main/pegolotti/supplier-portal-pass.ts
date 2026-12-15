import { AsyncLocalStorage } from 'node:async_hooks'
import { SupplierPortalHttpError, SupplierPortalPacingPause } from './supplier-failure-log'

const maxPauseMs = 24 * 60 * 60_000

export type SupplierPortalPassState = {
  startedAt: number
  requests: number
  pausedUntil: number | null
  resumeAfter: number | null
  interrupted: boolean
  // The caller's own cancellation, which also ends the pass's waits between requests.
  signal?: AbortSignal
}
export const supplierPortalPasses = new AsyncLocalStorage<SupplierPortalPassState>()
export const supplierPortalDocumentReads = new AsyncLocalStorage<number>()
export const supplierPortalWaitObservers = new AsyncLocalStorage<(waitMs: number) => void>()
export const supplierPortalAccountChecks = new AsyncLocalStorage<true>()
// The portal's own wait for this supplier, shared by every caller and stored as soon as it is met.
// passUntil holds only this background pass: our own resume date after a paused pass.
export type SupplierPortalWaitMemory = {
  until: number
  passUntil: number
  record(until: number): void
}
export const supplierPortalWaitMemories = new AsyncLocalStorage<SupplierPortalWaitMemory>()

// The end-of-pass account check met a portal wait: the account verified before the pass stands.
export class SupplierPortalAccountCheckDeferred extends SupplierPortalPacingPause {}

// One read pass: the portal's long waits end it with a resume date instead of holding it open.
export function createSupplierPortalPass(signal?: AbortSignal) {
  const pass: SupplierPortalPassState = {
    startedAt: Date.now(),
    requests: 0,
    pausedUntil: null,
    resumeAfter: null,
    interrupted: false,
    signal
  }
  return {
    run: <T>(work: () => T): T => supplierPortalPasses.run(pass, work),
    // The session closed under one of its reads: the pass resumes as an interrupted one.
    interrupted: (): boolean => pass.interrupted,
    resumeAt: (): string | null => {
      const at = Math.max(pass.pausedUntil ?? 0, pass.resumeAfter ?? 0)
      return at ? new Date(at).toISOString() : null
    }
  }
}

// Ends early when the session closes or the pass's caller cancels.
export function sleepSupplierPortalWait(
  ms: number,
  lifetime: AbortSignal,
  caller?: AbortSignal
): Promise<void> {
  const signal = caller ? AbortSignal.any([lifetime, caller]) : lifetime
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const abort = (): void => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort)
      resolve()
    }, ms)
    signal.addEventListener('abort', abort, { once: true })
  })
}

export function inSupplierPortalPass(): boolean {
  return supplierPortalPasses.getStore() !== undefined
}

export function withSupplierPortalDocumentRead<T>(gapMs: number, read: () => T): T {
  return supplierPortalDocumentReads.run(gapMs, read)
}

// Lets a sandbox deadline leave out the time the portal asked us to wait.
export function observeSupplierPortalPacing<T>(onWait: (waitMs: number) => void, work: () => T) {
  return supplierPortalWaitObservers.run(onWait, work)
}

// Confirms the account at the end of a pass; when the portal asks to wait, the pre-pass account stands.
export async function withSupplierPortalAccountCheck(
  expected: string | null,
  check: () => Promise<string>
): Promise<string> {
  try {
    return await supplierPortalAccountChecks.run(true, check)
  } catch (error) {
    if (expected && error instanceof SupplierPortalAccountCheckDeferred) {
      return expected
    }
    throw error
  }
}

export function isSupplierPortalPushback(error: unknown): boolean {
  return (
    error instanceof SupplierPortalPacingPause ||
    (error instanceof SupplierPortalHttpError && [429, 503].includes(error.status))
  )
}

export function pauseSupplierPortalPass(
  pass: SupplierPortalPassState,
  waitMs: number,
  now: number
): never {
  pass.pausedUntil = now + Math.min(maxPauseMs, waitMs)
  throw new SupplierPortalPacingPause(new Date(pass.pausedUntil).toISOString())
}

// One supplier's stored portal wait.
export type SupplierPortalWaitStore = {
  read(): Promise<SupplierStoredPortalWait | null> | SupplierStoredPortalWait | null
  record(until: number): Promise<void> | void
}
export type SupplierStoredPortalWait = { portalUntil: number | null; passUntil: number | null }

// Seeds the session's pacer with a wait stored before a restart, and stores a new one for the next start.
export async function withStoredSupplierPortalWait<T>(
  store: SupplierPortalWaitStore | undefined,
  work: () => Promise<T>
): Promise<T> {
  if (!store) {
    return work()
  }
  const stored = await Promise.resolve(store.read()).catch(() => null)
  const memory: SupplierPortalWaitMemory = {
    until: stored?.portalUntil ?? 0,
    passUntil: stored?.passUntil ?? 0,
    record: (until) =>
      void Promise.resolve()
        .then(() => store.record(until))
        .catch((error: unknown) =>
          console.warn('[Pegolotti] Supplier portal wait not stored', error)
        )
  }
  return supplierPortalWaitMemories.run(memory, work)
}
