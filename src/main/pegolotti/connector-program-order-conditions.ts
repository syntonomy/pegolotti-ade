import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import type { PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import { pegolottiSupplierOrderConditionsSchema } from '../../shared/pegolotti-supplier-order-conditions'
import { runSupplierConnectorProgram } from './connector-program'
import { sameSupplierOrigin } from './supplier-portal-origin'

export async function readConnectorProgramOrderConditions(
  manifest: PegolottiDeclarativeSupplierManifest,
  transport: Parameters<typeof runSupplierConnectorProgram>[3],
  cart: PegolottiSupplierCart,
  path: string
) {
  if (!manifest.programs?.orderConditions) {
    return undefined
  }
  const result = await runSupplierConnectorProgram(
    manifest,
    'orderConditions',
    {
      cart,
      path,
      requirements: manifest.orderRequirements ?? [],
      observedAt: new Date().toISOString()
    },
    transport
  )
  const conditions = pegolottiSupplierOrderConditionsSchema.parse(
    result && typeof result === 'object' && 'orderConditions' in result
      ? result.orderConditions
      : null
  )
  if (conditions.some(({ sourceUrl }) => !sameSupplierOrigin(sourceUrl, manifest.origin))) {
    throw new Error('Les conditions doivent provenir du portail fournisseur.')
  }
  return conditions
}
