import {
  currentPegolottiDatabaseAuthority,
  withoutPegolottiDatabaseAuthority
} from './pegolotti-database-authority'
import { SupplierLoginRequired } from '../supplier-adapter'
import { OrderCatalogueProposalRefused } from '../order-catalogue-publication-refusal'
import { isPegolottiDatabaseRead } from './pegolotti-database-read-operations'
import {
  PEGOLOTTI_STORAGE_CRASH_LOOP,
  PEGOLOTTI_STORAGE_STOPPED,
  PEGOLOTTI_STORAGE_TIMEOUT,
  PegolottiStorageUnavailable
} from './pegolotti-storage-unavailable'
import { spawnPegolottiDatabaseWorker } from './pegolotti-database-worker-host'
import { WorkerThreadRequestQueue } from '../../worker-threads/worker-thread-request-queue'
import type { WorkerThreadFactory } from '../../worker-threads/worker-thread-transport'
import {
  PEGOLOTTI_DATABASE_OPERATIONS,
  type PegolottiDatabaseTarget
} from './pegolotti-database-operations'
import type {
  AsyncDatabaseMethods,
  PegolottiDatabaseEvent,
  PegolottiDatabaseProgress,
  PegolottiDatabaseRequest,
  PegolottiDatabaseResponse,
  PegolottiDatabaseScope
} from './pegolotti-database-protocol'

export class PegolottiDatabaseClient {
  private readonly queue: WorkerThreadRequestQueue<
    PegolottiDatabaseRequest,
    PegolottiDatabaseResponse | PegolottiDatabaseProgress
  >
  private readonly hostAuthorities = new Map<
    number,
    { guards: readonly (() => void)[]; error?: unknown }
  >()
  private currentRevision = 0
  private readonly authority = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)

  constructor(
    private readonly scope: PegolottiDatabaseScope,
    private readonly onEvent: (event: PegolottiDatabaseEvent) => void = () => {},
    factory: WorkerThreadFactory = spawnPegolottiDatabaseWorker,
    idleTeardownMs: number | null = null,
    private readonly onMutation?: (
      target?: PegolottiDatabaseTarget,
      operation?: string,
      args?: unknown[]
    ) => void,
    private readonly assertAccess?: () => void
  ) {
    Atomics.store(new Int32Array(this.authority), 0, 1)
    this.queue = new WorkerThreadRequestQueue({
      factory,
      idleTeardownMs,
      maxConsecutiveDeaths: 2,
      queueCap: {
        maxQueuedCalls: 500,
        describeFull: () => 'Trop de demandes attendent le stockage Pegolotti.'
      },
      awaitRetirement: true,
      isProgress: (message) => this.checkHostAuthority(message),
      createUnavailableError: (message) => new Error(message),
      describeTimeout: () => PEGOLOTTI_STORAGE_TIMEOUT,
      describeExit: (code) => `${PEGOLOTTI_STORAGE_STOPPED} (${code}).`,
      describeCrashLoop: () => PEGOLOTTI_STORAGE_CRASH_LOOP,
      onUnavailable: (error) => {
        this.invalidate()
        console.warn('[pegolotti] Stockage indisponible', error)
      }
    })
  }

  async call(
    target: PegolottiDatabaseTarget,
    operation: string,
    args: unknown[],
    assertAccess?: () => void
  ): Promise<unknown> {
    const guards = [
      ...currentPegolottiDatabaseAuthority(),
      ...(authorities.get(args) ?? []),
      ...(this.assertAccess ? [this.assertAccess] : []),
      ...(assertAccess ? [assertAccess] : [])
    ]
    for (const guard of guards) {
      requireSynchronousAuthority(guard)
    }
    let requestId: number | undefined
    const mutates = !isPegolottiDatabaseRead(target, operation)
    if (mutates) {
      this.invalidate(target, operation, args)
    }
    let settled = false
    try {
      const response = await this.queue
        .dispatch((id) => {
          requestId = id
          this.hostAuthorities.set(id, { guards })
          return {
            id,
            scope: this.scope,
            target,
            operation,
            args,
            authority: this.authority,
            hasHostAuthority: guards.length > 0
          }
        }, 60_000)
        .catch((error: unknown) => {
          throw new PegolottiStorageUnavailable(error, mutates)
        })
      if (!('ok' in response)) {
        throw new Error('Le stockage Pegolotti a renvoyé un message incomplet.')
      }
      for (const guard of guards) {
        requireSynchronousAuthority(guard)
      }
      if (mutates) {
        this.invalidate(target, operation, args)
      }
      settled = true
      for (const event of response.events) {
        withoutPegolottiDatabaseAuthority(() => this.onEvent(event))
      }
      if (!response.ok) {
        const failedAuthority =
          requestId === undefined ? undefined : this.hostAuthorities.get(requestId)?.error
        throw failedAuthority ?? databaseError(response)
      }
      return response.value
    } finally {
      if (mutates && !settled) {
        this.invalidate(target, operation, args)
      }
      if (requestId !== undefined) {
        this.hostAuthorities.delete(requestId)
      }
    }
  }

  private checkHostAuthority(message: { id: number }): boolean {
    if (!('authorityCheck' in message)) {
      return false
    }
    const checkpoint = message.authorityCheck
    if (
      !(checkpoint instanceof SharedArrayBuffer) ||
      checkpoint.byteLength !== Int32Array.BYTES_PER_ELEMENT
    ) {
      return true
    }
    const decision = new Int32Array(checkpoint)
    const authority = this.hostAuthorities.get(message.id)
    try {
      if (!authority || Atomics.load(new Int32Array(this.authority), 0) !== 1) {
        throw new Error('Cette opération ne correspond plus au profil actif.')
      }
      for (const guard of authority.guards) {
        requireSynchronousAuthority(guard)
      }
      Atomics.store(decision, 0, 1)
    } catch (error) {
      if (authority) {
        authority.error = error
      }
      Atomics.store(decision, 0, -1)
    } finally {
      Atomics.notify(decision, 0)
    }
    return true
  }

  revision(): number {
    return this.currentRevision
  }

  private invalidate(target?: PegolottiDatabaseTarget, operation?: string, args?: unknown[]): void {
    this.currentRevision++
    this.onMutation?.(target, operation, args)
  }

  methods<T, K extends keyof T>(
    target: PegolottiDatabaseTarget,
    operations: readonly K[],
    prepare: (operation: K, args: unknown[]) => unknown[] = (_operation, args) => args
  ): AsyncDatabaseMethods<T, K> {
    return databaseMethods(operations, (operation, args) =>
      this.call(target, String(operation), prepare(operation, args))
    )
  }

  dispose(): void {
    this.invalidate()
    Atomics.store(new Int32Array(this.authority), 0, 0)
    this.queue.dispose()
  }
}

export function databaseAuthority(args: unknown[], positions: readonly number[]): unknown[] {
  const prepared = [...args]
  for (const position of positions) {
    const authority = args[position]
    if (authority !== undefined && !isAuthority(authority)) {
      throw new Error('L’autorisation de cette opération est invalide.')
    }
    if (isAuthority(authority)) {
      requireSynchronousAuthority(authority)
    }
    prepared[position] = { pegolottiDatabaseAuthority: true }
  }
  const guards = positions.flatMap((position) => {
    const guard = args[position]
    return isAuthority(guard) ? [guard] : []
  })
  authorities.set(prepared, guards)
  return prepared
}

const authorities = new WeakMap<unknown[], readonly (() => void)[]>()
function requireSynchronousAuthority(guard: () => unknown): void {
  const result = guard()
  if (result && (typeof result === 'object' || typeof result === 'function') && 'then' in result) {
    throw new Error('La vérification d’autorisation doit rester synchrone.')
  }
}

export { PEGOLOTTI_DATABASE_OPERATIONS }

export function databaseMethods<T, K extends keyof T>(
  operations: readonly K[],
  call: (operation: K, args: unknown[]) => Promise<unknown>
): AsyncDatabaseMethods<T, K> {
  const methods = Object.fromEntries(
    operations.map((operation) => [operation, (...args: unknown[]) => call(operation, args)])
  )
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the listed operation preserves its typed arguments and returns the same method result across the worker boundary.
  return methods as AsyncDatabaseMethods<T, K>
}

function databaseError(response: Extract<PegolottiDatabaseResponse, { ok: false }>): Error {
  if (response.refusal) {
    return new OrderCatalogueProposalRefused(response.refusal)
  }
  if (response.name === 'SupplierLoginRequired') {
    return new SupplierLoginRequired(response.error)
  }
  return Object.assign(new Error(response.error), {
    name: response.name ?? 'Error',
    status: response.status,
    code: response.code
  })
}

function isAuthority(value: unknown): value is () => void {
  return typeof value === 'function'
}
