import { createHash } from 'node:crypto'
import type { AwaitableDatabaseMethods } from './database-worker/pegolotti-database-protocol'
import type { PegolottiConnectorActivationStore } from './database-worker/connector-storage-client'
import type { readPegolottiConnectorTaskRequest } from './connector-onboarding'
import {
  connectorProgramRoles,
  type ConnectorProgramRole
} from '../../shared/pegolotti-connector-program'
import {
  inspectConnectorCandidateManifest,
  type ConnectorManifestIssue
} from './connector-candidate-manifest'
import { runPegolottiConnectorRecipe } from './connector-recipe'
import { connectorRecipeDiagnostic } from './connector-recipe-diagnostic'
import { getConnectorPortalDiscovery } from './connector-portal-onboarding'
import { connectorObservedDocumentIssues } from './connector-observed-documents'
import {
  connectorObservedCapabilityIssues,
  connectorObservedOrderRequirements
} from './connector-observed-capabilities'
import { runConnectorProgramTest, type ConnectorProgramTest } from './connector-program-recipe'
import { verifySupplierConnectorLiveRead } from './supplier-connectors'
import { connectorAuthoringCoverage } from './connector-authoring-coverage'
import {
  probeConnectorLiveCart,
  ConnectorLiveCartProbeFailure,
  type ConnectorLiveCartProbe
} from './connector-live-cart-probe'

type Request = NonNullable<ReturnType<typeof readPegolottiConnectorTaskRequest>>
type Store = AwaitableDatabaseMethods<Pick<PegolottiConnectorActivationStore, 'activeDelivery'>>
const testedPrograms = new Map<
  string,
  { digest: string; roles: Set<ConnectorProgramRole>; cart?: ConnectorLiveCartProbe }
>()

export async function validateConnectorAuthoring(input: {
  blob: string
  profileId: string
  request: Request
  store: Store
  scopeKey: string
  current: () => boolean
  tests?: ConnectorProgramTest[]
  mode: 'test' | 'delivery'
  liveCart?: boolean
}) {
  const changed = () => ({
    success: false as const,
    report: { code: 'connector_delivery_changed' }
  })
  if (!input.current()) {
    return changed()
  }
  let issues: ConnectorManifestIssue[] | undefined
  const manifest = await inspectConnectorCandidateManifest(
    input.blob,
    input.request,
    input.store,
    (found) => {
      issues = found
    }
  )
  if (typeof manifest === 'string') {
    return { success: false as const, report: { code: manifest, issues } }
  }
  const discovery = getConnectorPortalDiscovery(input.profileId, input.request.taskId)
  const evidence = () =>
    discovery?.origin === manifest.origin ? discovery.readCapabilityRequirements() : []
  const documents = () =>
    discovery?.origin === manifest.origin ? discovery.readDocumentRequirements() : undefined
  const omitted = () => [
    ...connectorObservedDocumentIssues(manifest, documents()),
    ...connectorObservedCapabilityIssues(manifest, evidence())
  ]
  const missing = omitted()
  if (missing.length) {
    return {
      success: false as const,
      report: {
        code: 'manifest-invalid',
        issues: missing,
        portal: { orderRequirements: connectorObservedOrderRequirements(evidence()) }
      }
    }
  }
  const digest = createHash('sha256').update(JSON.stringify(manifest)).digest('hex')
  const receipt = testedPrograms.get(input.scopeKey)
  const checked = receipt?.digest === digest ? receipt.roles : new Set<ConnectorProgramRole>()
  for (const test of input.tests ?? []) {
    try {
      await runConnectorProgramTest(manifest, test)
      if (!test.expectedFailure) {
        checked.add(test.role)
      }
    } catch (error) {
      testedPrograms.delete(input.scopeKey)
      return {
        success: false as const,
        report: {
          code: 'program-test-failed',
          role: test.role,
          diagnostic: connectorRecipeDiagnostic(error, 'program')
        }
      }
    }
    if (!input.current()) {
      return changed()
    }
  }
  const saved = {
    digest,
    roles: checked,
    cart: receipt?.digest === digest ? receipt.cart : undefined
  }
  testedPrograms.set(input.scopeKey, saved)
  while (testedPrograms.size > 64) {
    testedPrograms.delete(testedPrograms.keys().next().value!)
  }
  const roles =
    manifest.version === 1
      ? connectorProgramRoles.filter((role) => manifest.programs?.[role] !== undefined)
      : []
  const untested = roles.filter((role) => !checked.has(role))
  if (untested.length) {
    return {
      success: false as const,
      report: {
        code: 'program-tests-required',
        roles: untested,
        testedRoles: [...checked],
        next: 'Teste chaque script avec une fixture fictive et un résultat attendu avant livraison.'
      }
    }
  }
  if (input.mode === 'delivery' && manifest.routes.cart && !saved.cart?.restored) {
    return {
      success: false as const,
      report: {
        code: 'live-cart-test-required',
        next: 'Appelle tester_manifeste_connecteur avec panierReel:true pour vérifier et rétablir le panier réel avant livraison.'
      }
    }
  }
  let recipe
  try {
    recipe = await runPegolottiConnectorRecipe(manifest)
  } catch (error) {
    return {
      success: false as const,
      report: { code: 'recipe-failed', diagnostic: connectorRecipeDiagnostic(error, 'protocol') }
    }
  }
  if (!input.current()) {
    return changed()
  }
  try {
    const live = await verifySupplierConnectorLiveRead(input.profileId, manifest, input.current)
    if (!input.current()) {
      return changed()
    }
    const finalIssues = [
      ...omitted(),
      ...connectorObservedCapabilityIssues(manifest, evidence(), live)
    ]
    if (finalIssues.length) {
      return {
        success: false as const,
        report: {
          code: 'observed-capability-omitted',
          issues: finalIssues,
          portal: { orderRequirements: connectorObservedOrderRequirements(evidence(), live) }
        }
      }
    }
    if (saved.cart && saved.cart.accountKey !== live.accountKey) {
      saved.cart = undefined
      return {
        success: false as const,
        report: {
          code: 'live-cart-test-required',
          next: 'Le compte a changé depuis le test du panier. Relance le test réversible sur ce compte.'
        }
      }
    }
    if (input.liveCart && manifest.routes.cart) {
      try {
        saved.cart = await probeConnectorLiveCart(input.profileId, manifest, input.current)
      } catch (error) {
        testedPrograms.delete(input.scopeKey)
        return {
          success: false as const,
          report: {
            code: 'live-cart-test-failed',
            ...(error instanceof ConnectorLiveCartProbeFailure && {
              cart: { operations: error.proof.operations, restored: error.proof.restored },
              message: error.message,
              ...(error.restorationDiagnostic && {
                restorationDiagnostic: error.restorationDiagnostic
              })
            }),
            diagnostic:
              error instanceof ConnectorLiveCartProbeFailure
                ? error.diagnostic
                : connectorRecipeDiagnostic(error, 'portal')
          }
        }
      }
    }
    return {
      success: true as const,
      manifest,
      report: {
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
          orderRequirements: connectorObservedOrderRequirements(evidence(), live),
          ordersRead: live.ordersRead,
          invoicesRead: live.invoicesRead,
          offerRead: live.offerRead,
          promotionsRead: live.promotionsRead
        },
        programTests: { roles: [...checked], cases: input.tests?.length ?? 0 },
        liveCart: saved.cart && {
          operations: saved.cart.operations,
          restored: saved.cart.restored
        },
        coverage: connectorAuthoringCoverage(manifest, evidence(), documents(), live, saved.cart)
      }
    }
  } catch (error) {
    return {
      success: false as const,
      report: { code: 'portal-read-failed', diagnostic: connectorRecipeDiagnostic(error, 'portal') }
    }
  }
}
