import type { PegolottiSupplierId } from '../../shared/pegolotti'
import type { PegolottiLogReporter } from './pegolotti-logs'
import { isPegolottiLogSuccess } from '../../shared/pegolotti-logs'

/** A lost supplier session is logged once, however many reads hit it, until it is connected again. */
export class SupplierSessionEpisodes {
  private readonly open = new Set<PegolottiSupplierId>()

  constructor(private readonly forward: PegolottiLogReporter) {}

  readonly report: PegolottiLogReporter = (event) => {
    const { supplierId } = event
    if (
      !isPegolottiLogSuccess(event) &&
      event.code === 'login-required' &&
      supplierId !== undefined
    ) {
      if (this.open.has(supplierId)) {
        return
      }
      this.open.add(supplierId)
    }
    this.forward(event)
  }

  close(id: PegolottiSupplierId): void {
    this.open.delete(id)
  }
}
