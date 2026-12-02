import { setTimeout as delay } from 'node:timers/promises'
import { isPegolottiConnectorId, type PegolottiSupplierId } from '../../shared/pegolotti'
import type { SupplierAdapter } from './supplier-adapter'

type PreviewStatus = 'checking' | 'ready' | 'unavailable'
type PreviewCheck = { controller: AbortController; status: PreviewStatus }

export class SupplierPortalPreviewChecks {
  private readonly checks = new Map<PegolottiSupplierId, PreviewCheck>()

  constructor(private readonly onChange?: (id: PegolottiSupplierId) => void) {}

  status(supplier: SupplierAdapter, connected: boolean) {
    if (isPegolottiConnectorId(supplier.id) && supplier.openCataloguePreview) {
      return (connected && this.checks.get(supplier.id)?.status) || 'awaiting-connection'
    }
    return undefined
  }

  forget(id: PegolottiSupplierId): void {
    this.checks.get(id)?.controller.abort()
    this.checks.delete(id)
  }

  stop(): void {
    for (const id of this.checks.keys()) {
      this.forget(id)
    }
  }

  begin({ id, openCataloguePreview }: SupplierAdapter, accountKey: string): void {
    const previous = this.checks.get(id)
    if (
      !isPegolottiConnectorId(id) ||
      !openCataloguePreview ||
      previous?.status === 'checking' ||
      previous?.status === 'ready'
    ) {
      return
    }
    const check: PreviewCheck = { controller: new AbortController(), status: 'checking' }
    const signal = AbortSignal.any([check.controller.signal, AbortSignal.timeout(40_000)])
    this.checks.set(id, check)
    this.onChange?.(id)
    const complete = (status: PreviewStatus) => {
      if (this.checks.get(id) === check) {
        check.status = status
        this.onChange?.(id)
      }
    }
    const run = async () => {
      const portal = await openCataloguePreview(accountKey, signal)
      try {
        for (let attempt = 0; attempt < 3; attempt += 1) {
          if (await portal.currentFrame()) {
            signal.throwIfAborted()
            return 'ready' as const
          }
          await delay(250, undefined, { signal, ref: false })
        }
        return 'unavailable' as const
      } finally {
        portal.close()
      }
    }
    void run().then(complete, () => complete('unavailable'))
  }
}
