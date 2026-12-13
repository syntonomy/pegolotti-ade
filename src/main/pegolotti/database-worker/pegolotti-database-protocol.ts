import type { OrderCatalogueProposalRefusal } from '../supplier-order-catalogue-proposal-evidence'
import type { PegolottiSupplierId } from '../../../shared/pegolotti'
import type { PegolottiLog, PegolottiLogSuccess } from '../../../shared/pegolotti-logs'
import type { SupplierIdentity } from '../supplier-adapter'
import type { PegolottiLogEvent } from '../pegolotti-logs'
import type { PegolottiDatabaseTarget } from './pegolotti-database-operations'

export type PegolottiDatabaseScope = {
  root: string
  suppliers?: readonly SupplierIdentity[]
  build?: string
}

export type PegolottiDatabaseEvent =
  | { kind: 'supplier'; supplierId: PegolottiSupplierId }
  | { kind: 'report'; event: PegolottiLogEvent | PegolottiLogSuccess }
  | { kind: 'log'; log: PegolottiLog }
  | { kind: 'basket' | 'discovery' }

export type PegolottiDatabaseRequest = {
  id: number
  scope: PegolottiDatabaseScope
  target: PegolottiDatabaseTarget
  operation: string
  args: unknown[]
  authority: SharedArrayBuffer
  hasHostAuthority: boolean
}

export type PegolottiDatabaseResponse =
  | { id: number; ok: true; value: unknown; events: PegolottiDatabaseEvent[] }
  | {
      id: number
      ok: false
      error: string
      name?: string
      status?: number
      code?: string
      refusal?: OrderCatalogueProposalRefusal
      events: PegolottiDatabaseEvent[]
    }

export type AsyncDatabaseMethods<T, K extends keyof T> = {
  [P in K]: T[P] extends (...args: infer A) => infer R ? (...args: A) => Promise<Awaited<R>> : never
}

export type PegolottiDatabaseProgress = {
  id: number
  authorityCheck: SharedArrayBuffer
  phase: 'execute' | 'commit'
}

export type AwaitableDatabaseMethods<T> = {
  [P in keyof T]: T[P] extends (...args: infer A) => infer R
    ? (...args: A) => Awaited<R> | Promise<Awaited<R>>
    : T[P]
}
