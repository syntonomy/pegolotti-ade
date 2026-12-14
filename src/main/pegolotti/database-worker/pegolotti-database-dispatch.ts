import { withPegolottiDatabaseRequest } from './pegolotti-database-request'
import { isMainThread } from 'node:worker_threads'
import { OrderCatalogueProposalRefused } from '../order-catalogue-publication-refusal'
import type { FinishedMaintenanceAttempt } from '../maintenance-metrics'
import { caseReviewPrompt } from '../supplier-order-case-review-prompt'
import { PEGOLOTTI_DATABASE_OPERATIONS } from './pegolotti-database-operations'
import { PEGOLOTTI_DATABASE_AUTHORITY_ARGUMENTS } from './pegolotti-database-authority-arguments'
import type {
  PegolottiDatabaseEvent,
  PegolottiDatabaseProgress,
  PegolottiDatabaseRequest,
  PegolottiDatabaseResponse
} from './pegolotti-database-protocol'
import { PegolottiDatabaseStores } from './pegolotti-database-worker-stores'

export function createPegolottiDatabaseDispatcher(
  postProgress?: (message: PegolottiDatabaseProgress) => void
) {
  let opened: PegolottiDatabaseStores | undefined
  let root: string | undefined
  let events: PegolottiDatabaseEvent[] = []

  function assertAuthority(
    request: PegolottiDatabaseRequest,
    phase: 'execute' | 'commit' = 'execute'
  ): void {
    const { authority } = request
    if (
      !(authority instanceof SharedArrayBuffer) ||
      authority.byteLength !== Int32Array.BYTES_PER_ELEMENT ||
      Atomics.load(new Int32Array(authority), 0) !== 1
    ) {
      throw new Error('Cette opération ne correspond plus au profil actif.')
    }
    if (request.hasHostAuthority) {
      if (!postProgress) {
        throw new Error('La vérification d’autorité du stockage est indisponible.')
      }
      const checkpoint = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)
      const decision = new Int32Array(checkpoint)
      postProgress({ id: request.id, authorityCheck: checkpoint, phase })
      if (Atomics.load(decision, 0) === 0) {
        if (isMainThread) {
          throw new Error('Le contrôle du stockage ne peut pas bloquer le thread principal.')
        }
        Atomics.wait(decision, 0, 0, 5_000)
      }
      if (Atomics.load(decision, 0) !== 1 || Atomics.load(new Int32Array(authority), 0) !== 1) {
        throw new Error('L’autorisation de cette opération a changé.')
      }
    }
  }

  function argumentsFor(
    request: PegolottiDatabaseRequest,
    stores: PegolottiDatabaseStores
  ): unknown[] {
    const assertCurrent = () => assertAuthority(request)
    const args = [...request.args]
    for (const index of PEGOLOTTI_DATABASE_AUTHORITY_ARGUMENTS[request.target]?.[
      request.operation
    ] ?? []) {
      const value = args[index]
      if (
        !value ||
        typeof value !== 'object' ||
        !('pegolottiDatabaseAuthority' in value) ||
        value.pegolottiDatabaseAuthority !== true
      ) {
        throw new Error('L’autorisation de cette opération est absente.')
      }
      args[index] = assertCurrent
    }
    if (request.target === 'recipeNeedBindings' && request.operation === 'bind') {
      args[3] = stores.suppliers().restaurantStore
    }
    if (request.target === 'orderCatalogueCases' && request.operation === 'reserveReviewDelivery') {
      args[2] = caseReviewPrompt
    }
    if (request.target === 'logs' && request.operation === 'maintenanceMetrics') {
      const attempts = args[2]
      args[2] =
        attempts instanceof Map
          ? (id: string): FinishedMaintenanceAttempt | null => {
              const value: unknown = attempts.get(id)
              if (
                !value ||
                typeof value !== 'object' ||
                !('startedAt' in value) ||
                !('completedAt' in value) ||
                !('retry' in value) ||
                (value.startedAt !== null && typeof value.startedAt !== 'string') ||
                (value.completedAt !== null && typeof value.completedAt !== 'string') ||
                typeof value.retry !== 'boolean'
              ) {
                return null
              }
              return {
                startedAt: value.startedAt,
                completedAt: value.completedAt,
                retry: value.retry
              }
            }
          : null
    }
    return args
  }

  async function execute(request: PegolottiDatabaseRequest): Promise<PegolottiDatabaseResponse> {
    events = []
    try {
      assertAuthority(request)
      if (root !== undefined && root !== request.scope.root) {
        throw new Error('Le stockage Pegolotti appartient à un autre profil.')
      }
      root = request.scope.root
      opened ??= new PegolottiDatabaseStores(request.scope, (event) => events.push(event))
      if (
        !Object.hasOwn(PEGOLOTTI_DATABASE_OPERATIONS, request.target) ||
        !PEGOLOTTI_DATABASE_OPERATIONS[request.target].some((op) => op === request.operation)
      ) {
        throw new Error('Cette opération de stockage Pegolotti est inconnue.')
      }
      if (request.target === 'pos') {
        return {
          id: request.id,
          ok: true,
          value: await opened.pos(request.args, () => assertAuthority(request)),
          events
        }
      }
      const target = opened.target(request.target)
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the public operation whitelist above rejects every unregistered property; the retrieved value is checked before invocation.
      const methods = target as unknown as Record<string, unknown>
      const operation = methods[request.operation]
      if (!isDatabaseOperation(operation)) {
        throw new Error('Cette méthode de stockage Pegolotti est indisponible.')
      }
      const value: unknown = await operation.apply(target, argumentsFor(request, opened))
      return { id: request.id, ok: true, value, events }
    } catch (error) {
      opened = undefined
      return {
        id: request.id,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        ...(error instanceof Error && { name: error.name }),
        ...(error &&
        typeof error === 'object' &&
        'status' in error &&
        typeof error.status === 'number'
          ? { status: error.status }
          : {}),
        ...(error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
          ? { code: error.code }
          : {}),
        ...(error instanceof OrderCatalogueProposalRefused && { refusal: error.refusal }),
        events: []
      }
    }
  }

  return (request: PegolottiDatabaseRequest) =>
    withPegolottiDatabaseRequest(
      {
        assertCurrent: () => assertAuthority(request),
        assertCommit: () => assertAuthority(request, 'commit')
      },
      () => execute(request)
    )
}

function isDatabaseOperation(value: unknown): value is (...args: unknown[]) => unknown {
  return typeof value === 'function'
}
