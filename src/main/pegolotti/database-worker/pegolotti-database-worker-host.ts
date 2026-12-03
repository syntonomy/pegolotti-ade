import { spawnWorkerThread } from '../../worker-threads/worker-thread-spawn'
import {
  currentWorkerEntryLayout,
  resolveWorkerThreadEntryPath
} from '../../worker-threads/worker-thread-entry-path'
import type { WorkerThreadFactory } from '../../worker-threads/worker-thread-transport'

let factory: WorkerThreadFactory = () =>
  spawnWorkerThread(
    resolveWorkerThreadEntryPath(
      currentWorkerEntryLayout(__dirname),
      'pegolotti-database-worker-entry.js'
    ),
    { name: 'pegolotti-database', resourceLimits: { maxOldGenerationSizeMb: 512 } }
  )

export function setPegolottiDatabaseWorkerFactory(next: WorkerThreadFactory): void {
  factory = next
}

export const spawnPegolottiDatabaseWorker: WorkerThreadFactory = () => factory()
