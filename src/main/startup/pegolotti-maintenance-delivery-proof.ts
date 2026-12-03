import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'

export function pegolottiMaintenanceDeliveryProof(
  logs: PegolottiLogStore,
  hasOrigin: () => boolean
) {
  let expectedRevision = logs.deliveryRevision
  let writing = false
  let invalidated = false
  const isCurrent = () =>
    !invalidated && hasOrigin() && logs.deliveryRevision === expectedRevision + (writing ? 1 : 0)
  const assertCurrent = () => {
    if (!isCurrent()) {
      throw new Error('La preuve de livraison ou son autorisation a changé.')
    }
  }
  const port = logs.maintenanceDeliveryFor(assertCurrent)
  function read<A extends unknown[], R>(operation: (...args: A) => Promise<R>) {
    return async (...args: A): Promise<R> => {
      assertCurrent()
      const result = await operation(...args)
      assertCurrent()
      return result
    }
  }
  function write<A extends unknown[], R>(operation: (...args: A) => Promise<R>) {
    return async (...args: A): Promise<R> => {
      assertCurrent()
      if (writing) {
        throw new Error('Une écriture de cette livraison est déjà en cours.')
      }
      writing = true
      try {
        const result = await operation(...args)
        if (!hasOrigin() || logs.deliveryRevision !== expectedRevision + 2) {
          throw new Error('La preuve de livraison ou son autorisation a changé.')
        }
        expectedRevision += 2
        return result
      } catch (error) {
        invalidated = true
        throw error
      } finally {
        writing = false
      }
    }
  }
  const journal = {
    read: read(port.read),
    readActive: read(port.readActive),
    readSourceReview: read(port.readSourceReview),
    recordSourceReview: write(port.recordSourceReview),
    recordValidation: write(port.recordValidation),
    authorize: write(port.authorize),
    recordObservation: write(port.recordObservation),
    cancelUnstartedInstall: write(port.cancelUnstartedInstall)
  }
  return { journal, isCurrent, assertCurrent }
}
