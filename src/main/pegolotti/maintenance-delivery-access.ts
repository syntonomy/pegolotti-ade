import type { MaintenanceDeliveryJournal } from './maintenance-delivery-journal'

export type MaintenanceDeliveryAccess = {
  [K in keyof MaintenanceDeliveryJournal]: MaintenanceDeliveryJournal[K] extends (
    ...args: infer A
  ) => infer R
    ? (...args: A) => R | Promise<R>
    : never
}
