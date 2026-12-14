import { AsyncLocalStorage } from 'node:async_hooks'
import { SupplierPortalHttpError, SupplierPortalPacingPause } from './supplier-failure-log'

const maxPauseMs = 24 * 60 * 60_000

export type SupplierPortalPassState = {
  startedAt: number
  requests: number
  pausedUntil: number | null
  resumeAfter: number | null
  interrupted: boolean
}
export const supplierPortalPasses = new AsyncLocalStorage<SupplierPortalPassState>()
export const supplierPortalDocumentReads = new AsyncLocalStorage<number>()
export const supplierPortalWaitObservers = new AsyncLocalStorage<(waitMs: number) => void>()
export const supplierPortalAccountChecks = new AsyncLocalStorage<true>()

// The end-of-pass account check met a portal wait: the account verified before the pass stands.
export class SupplierPortalAccountCheckDeferred extends SupplierPortalPacingPause {}

// One read pass: the portal's long waits end it with a resume date instead of holding it open.
export function createSupplierPortalPass() {
  const pass: SupplierPortalPassState = {
    startedAt: Date.now(),
    requests: 0,
    pausedUntil: null,
    resumeAfter: null,
    interrupted: false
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
