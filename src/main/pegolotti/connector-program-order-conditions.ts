import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import type { PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import { pegolottiSupplierOrderConditionsSchema } from '../../shared/pegolotti-supplier-order-conditions'
import { runSupplierConnectorProgram } from './connector-program'
import { sameSupplierOrigin } from './supplier-portal-origin'
import { SupplierPortalContractError } from './supplier-failure-log'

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
  const parsed = pegolottiSupplierOrderConditionsSchema.safeParse(
    result && typeof result === 'object' && 'orderConditions' in result
      ? result.orderConditions
      : null
  )
  if (
    !parsed.success ||
    parsed.data.some(({ sourceUrl }) => !sameSupplierOrigin(sourceUrl, manifest.origin))
  ) {
    throw new SupplierPortalContractError(
      'Les conditions doivent respecter le contrat du portail fournisseur.'
    )
  }
  return parsed.data
}
