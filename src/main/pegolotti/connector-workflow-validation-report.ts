import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import type {
  PegolottiConnectorLiveReadProof,
  PegolottiConnectorRecipeProof
} from '../../shared/pegolotti-connector-recipe-proof'
import type { ConnectorProgramRole } from '../../shared/pegolotti-connector-program'
import type { ConnectorDocumentRequirements } from './connector-observed-documents'
import {
  connectorObservedOrderRequirements,
  type ConnectorCapabilityEvidence
} from './connector-observed-capabilities'
import { connectorAuthoringCoverage } from './connector-authoring-coverage'
import type { ConnectorLiveCartProbe } from './connector-live-cart-probe'

export const connectorAuthoringChanged = () => ({
  success: false as const,
  report: { code: 'connector_delivery_changed' }
})

export function connectorWorkflowValidationReport(input: {
  manifest: PegolottiConnectorManifest
  recipe: PegolottiConnectorRecipeProof
  live: PegolottiConnectorLiveReadProof
  evidence: readonly ConnectorCapabilityEvidence[]
  documents: ConnectorDocumentRequirements | undefined
  checked: Set<ConnectorProgramRole>
  tests: number
  cart?: ConnectorLiveCartProbe
}) {
  const { manifest, recipe, live, evidence, documents, checked, tests, cart } = input
  return {
    status: 'validated',
    source: 'fixture-and-native-read',
    fixture: {
      catalogue: recipe.catalogue,
      cart: recipe.cart,
      orders: recipe.orders,
      invoices: recipe.invoices
    },
    portal: {
      catalogue: live.catalogueRead,
      cartRead: live.cartRead,
      orderRequirements: connectorObservedOrderRequirements(evidence, live),
      ordersRead: live.ordersRead,
      invoicesRead: live.invoicesRead,
      offerRead: live.offerRead,
      promotionsRead: live.promotionsRead
    },
    programTests: { roles: [...checked], cases: tests },
    liveCart: cart && {
      operations: cart.operations,
      restored: cart.restored,
      ...(cart.checkout && { checkout: cart.checkout })
    },
    coverage: connectorAuthoringCoverage(manifest, evidence, documents, live, cart)
  }
}
