import type { PegolottiMetroInvoiceBackfill as State } from '../../shared/pegolotti-metro-invoice-backfill'
import type { AwaitableDatabaseMethods } from './database-worker/pegolotti-database-protocol'
import type { SupplierDatabaseRemote } from './database-worker/supplier-storage-client'
import {
  currentPegolottiDatabaseAuthority,
  withPegolottiDatabaseAuthority
} from './database-worker/pegolotti-database-authority'

type BackfillStorage = AwaitableDatabaseMethods<
  Pick<SupplierDatabaseRemote<'metroInvoiceBackfill'>, 'read' | 'start' | 'update'>
>

export class MetroInvoiceBackfillState {
  readonly ready: Promise<void>
  private current: State | null = null
  private commands = Promise.resolve()
  private persistence = Promise.resolve()

  constructor(
    private readonly store: BackfillStorage,
    private readonly onChange?: () => void
  ) {
    this.ready = Promise.resolve(store.read()).then((state) => {
      this.current = state
    })
  }

  read(): State | null {
    return this.current && { ...this.current }
  }

  async start(state: State): Promise<void> {
    await this.store.start(state)
    this.current = { ...state }
    this.onChange?.()
  }

  command<T>(run: () => Promise<T>): Promise<T> {
    const guards = currentPegolottiDatabaseAuthority()
    const execute = async () => {
      for (const guard of guards) {
        guard()
      }
      const result = await run()
      for (const guard of guards) {
        guard()
      }
      return result
    }
    const pending = this.commands.then(execute)
    this.commands = pending.then(
      () => undefined,
      () => undefined
    )
    return pending
  }

  record(state: State): Promise<State> {
    const previous = this.current
    const pending = this.persistence.then(async () => {
      if (
        this.current !== previous ||
        previous?.jobId !== state.jobId ||
        previous.status !== 'running'
      ) {
        return this.read() ?? state
      }
      const assertCurrent = () => {
        if (this.current !== previous) {
          throw new Error('Le rattrapage METRO a changé.')
        }
      }
      const current = { ...state, updatedAt: state.finishedAt ?? new Date().toISOString() }
      const saved = await withPegolottiDatabaseAuthority(assertCurrent, () =>
        this.store.update(current)
      )
      if (saved) {
        this.current = current
        this.onChange?.()
      }
      return this.read() ?? current
    })
    this.persistence = pending.then(
      () => undefined,
      () => undefined
    )
    return pending
  }
}
