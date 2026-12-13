import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import {
  connectorProgramRoles,
  type ConnectorProgramRole
} from '../../shared/pegolotti-connector-program'
import { runConnectorProgramTest, type ConnectorProgramTest } from './connector-program-recipe'
import type { ConnectorLiveCartProbe } from './connector-live-cart-probe'
import type { PegolottiConnectorRecipeProof } from '../../shared/pegolotti-connector-recipe-proof'
import type { ConnectorWorkflowRecord } from '../../shared/pegolotti-connector-workflow'
import { connectorWorkflowTests } from './connector-workflow-plan'
import {
  connectorPortalCartProofAt,
  connectorPortalCartProofFresh
} from './connector-workflow-portal-proof'

type TestReceipt = {
  digest: string
  roles: Set<ConnectorProgramRole>
  cart?: ConnectorLiveCartProbe & { verifiedAt?: number }
  recipe?: PegolottiConnectorRecipeProof
}
export const connectorAuthoringTestReceipts = new Map<string, TestReceipt>()

export function connectorWorkflowFixtureState(
  workflow: ConnectorWorkflowRecord | undefined,
  digest: string,
  receipt: TestReceipt | undefined,
  incoming: ConnectorProgramTest[],
  now = Date.now()
) {
  const checked = workflow
    ? new Set(
        workflow.roles
          .filter((role) => role.fixtureHash === role.implementationHash)
          .map((role) => role.role)
      )
    : receipt?.digest === digest
      ? receipt.roles
      : new Set<ConnectorProgramRole>()
  const priorRecipe =
    workflow?.fixture?.manifestDigest === digest
      ? workflow.fixture.recipeProof
      : receipt?.digest === digest
        ? receipt.recipe
        : undefined
  const saved: TestReceipt = {
    digest,
    roles: checked,
    cart: !workflow && receipt?.digest === digest ? receipt.cart : undefined,
    recipe: priorRecipe
  }
  const portal = workflow?.portal
  if (
    portal?.manifestDigest === digest &&
    portal.cartRestored &&
    connectorPortalCartProofFresh(portal, now) &&
    !saved.cart
  ) {
    saved.cart = {
      operations: [],
      restored: true,
      checkout: workflow?.fixture?.recipeProof?.liveRead?.checkout,
      verifiedAt: connectorPortalCartProofAt(portal)
    }
  }
  return {
    checked,
    priorRecipe,
    saved,
    tests: workflow ? connectorWorkflowTests(workflow) : incoming
  }
}

export async function checkConnectorWorkflowFixtures(
  manifest: PegolottiConnectorManifest,
  tests: readonly ConnectorProgramTest[],
  checked: Set<ConnectorProgramRole>,
  current: () => boolean,
  skipChecked = false
): Promise<{ role: ConnectorProgramRole; error: unknown } | undefined> {
  for (const role of connectorProgramRoles) {
    if (skipChecked && checked.has(role)) {
      continue
    }
    const cases = tests.filter((test) => test.role === role)
    if (!cases.length) {
      continue
    }
    try {
      for (const test of cases) {
        if (!current()) {
          throw new Error('connector-workflow-changed')
        }
        await runConnectorProgramTest(manifest, test)
      }
      if (cases.some((test) => !test.expectedFailure)) {
        checked.add(role)
      }
    } catch (error) {
      checked.delete(role)
      return { role, error }
    }
  }
  return undefined
}
