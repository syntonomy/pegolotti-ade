import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiLogReporter } from './pegolotti-logs'
import { supplierFailureLog } from './supplier-failure-log'

export async function withSupplierCartFailure<T>(
  supplierId: PegolottiLiveSupplierId,
  report: PegolottiLogReporter | undefined,
  work: () => Promise<T>,
  assertCurrent: () => void
): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (report) {
      assertCurrent()
      report({ ...supplierFailureLog(error), operation: 'collection', supplierId })
    }
    throw error
  }
}
