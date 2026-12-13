import type { SupplierAdapter } from './supplier-adapter'
import type { supplierInvoiceWorkflow } from './supplier-invoice-review'
import type { SupplierServiceRuntime } from './supplier-service-runtime'

type SupplierServiceLifecycleOptions = {
  runtime: SupplierServiceRuntime
  suppliers: SupplierAdapter[]
  analysis: ReturnType<typeof supplierInvoiceWorkflow>['analysis']
  dispose: () => void
}

export class SupplierServiceLifecycle {
  stopped = false
  private disposed = false
  private revision = 0
  private starting?: Promise<void>

  constructor(private readonly options: SupplierServiceLifecycleOptions) {}

  get ready(): Promise<void> {
    return this.starting ?? this.options.runtime.ready
  }

  start(): Promise<void> {
    if (this.disposed) {
      return Promise.reject(new Error('Ce service Pegolotti est fermé.'))
    }
    if (!this.starting) {
      const revision = this.revision
      this.stopped = false
      this.starting = this.options.runtime.ready.then(async () => {
        const { runtime, analysis, suppliers } = this.options
        if (this.stopped || revision !== this.revision) {
          return
        }
        await runtime.monitor.recover()
        if (this.stopped || revision !== this.revision) {
          return
        }
        for (const supplier of suppliers) {
          if (this.stopped || revision !== this.revision) {
            return
          }
          await runtime.commerce.recoverCataloguePromotions(supplier).catch(() => {
            console.warn('[pegolotti] Le reçu des promotions sera revérifié au prochain démarrage.')
          })
        }
        await runtime.collections.start()
        if (this.stopped || revision !== this.revision) {
          return
        }
        runtime.keepAlive.start()
        analysis.start(
          suppliers.filter(({ connectorArchived }) => !connectorArchived).map(({ id }) => id)
        )
      })
      void this.starting.catch((error: unknown) =>
        console.warn('[pegolotti] Démarrage indisponible', error)
      )
    }
    return this.starting
  }

  pause(): void {
    this.stopped = true
    this.revision++
    this.starting = undefined
    const { runtime, analysis } = this.options
    runtime.keepAlive.stop()
    runtime.connections.stop()
    runtime.collections.stop()
    analysis.stop()
    runtime.commerce.pause()
  }

  stop(): void {
    this.pause()
    this.disposed = true
    this.options.dispose()
  }
}
