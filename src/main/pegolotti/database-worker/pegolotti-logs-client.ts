import type { PegolottiLogStore as LocalLogStore, PegolottiLogEvent } from '../pegolotti-logs'
import type { FinishedMaintenanceAttempt } from '../maintenance-metrics'
import type {
  PegolottiLog,
  PegolottiLogFilters,
  PegolottiLogSuccess
} from '../../../shared/pegolotti-logs'
import {
  PegolottiDatabaseClient,
  databaseMethods,
  PEGOLOTTI_DATABASE_OPERATIONS
} from './pegolotti-database-client'
import type { AsyncDatabaseMethods } from './pegolotti-database-protocol'

const operations = PEGOLOTTI_DATABASE_OPERATIONS.logs.filter(
  (op) => op !== 'report' && op !== 'maintenanceMetrics' && op !== 'saveMaintenance'
)
type Remote = AsyncDatabaseMethods<LocalLogStore, (typeof operations)[number]>

export class PegolottiLogStore {
  private readonly client: PegolottiDatabaseClient
  private readonly remote: Remote
  private coordinatorEpoch = 0
  private deliveryEpoch = 0

  get coordinatorRevision(): number {
    return this.coordinatorEpoch
  }
  get deliveryRevision(): number {
    return this.deliveryEpoch
  }
  readonly maintenanceDelivery: AsyncDatabaseMethods<
    LocalLogStore['maintenanceDelivery'],
    (typeof PEGOLOTTI_DATABASE_OPERATIONS.maintenanceDelivery)[number]
  >

  constructor(
    root: string,
    build: string,
    onChange?: (log: PegolottiLog) => void,
    assertStorageAuthority?: () => void
  ) {
    this.client = new PegolottiDatabaseClient(
      { root, build },
      (event) => {
        if (event.kind === 'log') {
          onChange?.(event.log)
        }
      },
      undefined,
      60_000,
      undefined,
      assertStorageAuthority
    )
    this.remote = this.client.methods<LocalLogStore, keyof Remote>('logs', operations)
    this.maintenanceDelivery = this.maintenanceDeliveryFor()
  }

  maintenanceDeliveryFor(assertAccess?: () => void): typeof this.maintenanceDelivery {
    return databaseMethods(
      PEGOLOTTI_DATABASE_OPERATIONS.maintenanceDelivery,
      async (operation, args) => {
        const mutates = !['read', 'readActive', 'readSourceReview'].includes(operation)
        if (mutates) {
          this.deliveryEpoch++
        }
        try {
          return await this.client.call('maintenanceDelivery', operation, args, assertAccess)
        } finally {
          if (mutates) {
            this.deliveryEpoch++
          }
        }
      }
    )
  }

  readonly incidentIds: Remote['incidentIds'] = (...args) => this.remote.incidentIds(...args)
  readonly recordConnectorReview: Remote['recordConnectorReview'] = (...args) =>
    this.remote.recordConnectorReview(...args)
  readonly get: Remote['get'] = (...args) => this.remote.get(...args)
  readonly maintenance: Remote['maintenance'] = (...args) => this.remote.maintenance(...args)
  readonly automaticIncidents: Remote['automaticIncidents'] = (...args) =>
    this.remote.automaticIncidents(...args)
  readonly connectorDocumentIncidents: Remote['connectorDocumentIncidents'] = (...args) =>
    this.remote.connectorDocumentIncidents(...args)
  readonly list: Remote['list'] = (...args) => this.remote.list(...args)

  readonly report = (event: PegolottiLogEvent | PegolottiLogSuccess): void => {
    void this.client.call('logs', 'report', [event]).catch(() => {
      console.warn('[pegolotti] Le journal local n’a pas pu enregistrer un événement.')
    })
  }

  async maintenanceMetrics(
    profileId: string,
    filters: PegolottiLogFilters,
    readAttempt: ((incidentId: string) => FinishedMaintenanceAttempt | null) | null
  ): Promise<Awaited<ReturnType<LocalLogStore['maintenanceMetrics']>>> {
    let attempts: Map<string, FinishedMaintenanceAttempt> | null = null
    if (readAttempt) {
      try {
        attempts = new Map(
          (await this.incidentIds()).flatMap((id) => {
            const attempt = readAttempt(id)
            return attempt ? [[id, attempt] as const] : []
          })
        )
      } catch {
        attempts = null
      }
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the worker restores the attempt reader from this data-only map and returns the original metrics result.
    return this.client.call('logs', 'maintenanceMetrics', [
      profileId,
      filters,
      attempts
    ]) as Promise<ReturnType<LocalLogStore['maintenanceMetrics']>>
  }

  async saveMaintenance(...args: Parameters<LocalLogStore['saveMaintenance']>): Promise<void> {
    this.coordinatorEpoch++
    try {
      await this.client.call('logs', 'saveMaintenance', args)
    } finally {
      this.coordinatorEpoch++
    }
  }

  dispose(): void {
    this.coordinatorEpoch++
    this.deliveryEpoch++
    this.client.dispose()
  }
}
export type { PegolottiLogReporter, PegolottiLogEvent } from '../pegolotti-logs'
