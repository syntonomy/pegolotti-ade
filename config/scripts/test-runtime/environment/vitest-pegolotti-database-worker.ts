import type { createPegolottiDatabaseDispatcher } from '../../../../src/main/pegolotti/database-worker/pegolotti-database-dispatch'
import { inProcessWorker } from '../../../../src/main/worker-threads/in-process-worker.test-fixture'
import { setPegolottiDatabaseWorkerFactory } from '../../../../src/main/pegolotti/database-worker/pegolotti-database-worker-host'
import type { PegolottiDatabaseRequest } from '../../../../src/main/pegolotti/database-worker/pegolotti-database-protocol'

const defer = setImmediate
setPegolottiDatabaseWorkerFactory(() => {
  const module =
    import('../../../../src/main/pegolotti/database-worker/pegolotti-database-dispatch')
  let dispatch: ReturnType<typeof createPegolottiDatabaseDispatcher> | undefined
  return inProcessWorker<PegolottiDatabaseRequest>(async (request, emit) => {
    dispatch ??= (await module).createPegolottiDatabaseDispatcher(emit)
    return dispatch(request)
  }, defer).factory()
})
