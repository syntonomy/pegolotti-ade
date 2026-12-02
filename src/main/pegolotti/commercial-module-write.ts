import { pegolottiBasketCalculation } from './basket-calculation'
import type { PegolottiService } from './index'

export function assertPegolottiCommercialModuleWritable(service: PegolottiService): void {
  if (pegolottiBasketCalculation(service).isApplying()) {
    throw new Error('Le remplissage des paniers est en cours. Réessaie ensuite.')
  }
}
