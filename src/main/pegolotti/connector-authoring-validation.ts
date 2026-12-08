import type { AwaitableDatabaseMethods } from './database-worker/pegolotti-database-protocol'
import type { PegolottiConnectorActivationStore } from './database-worker/connector-storage-client'
import type { readPegolottiConnectorTaskRequest } from './connector-onboarding'
import { connectorProgramRoles } from '../../shared/pegolotti-connector-program'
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
import type { ConnectorProgramTest } from './connector-program-recipe'
import {
  checkConnectorWorkflowFixtures,
  connectorWorkflowFixtureState,
  connectorAuthoringTestReceipts as testedPrograms
} from './connector-workflow-fixtures'
import { connectorWorkflowDigest } from './connector-workflow-plan'
import type {
  ConnectorWorkflowRecord,
  ConnectorWorkflowOwner
} from '../../shared/pegolotti-connector-workflow'
import type { ConnectorWorkflowStore } from './connector-workflow-authoring'
export { validateConnectorAuthoring } from './connector-workflow-validation'
import { verifySupplierConnectorLiveRead } from './supplier-connectors'
import {
  connectorWorkflowValidationReport,
  connectorAuthoringChanged as changed
} from './connector-workflow-validation-report'
import { probeConnectorLiveCart, ConnectorLiveCartProbeFailure } from './connector-live-cart-probe'

type Request = NonNullable<ReturnType<typeof readPegolottiConnectorTaskRequest>>
type Store = AwaitableDatabaseMethods<Pick<PegolottiConnectorActivationStore, 'activeDelivery'>>

export type ConnectorAuthoringInput = {
  blob: string
  profileId: string
  request: Request
  store: Store
  scopeKey: string
  current: () => boolean
  tests?: ConnectorProgramTest[]
  mode: 'test' | 'delivery'
  liveCart?: boolean
  phase?: 'fictive' | 'portail'
  workflow?: { store: ConnectorWorkflowStore; owner: ConnectorWorkflowOwner }
  preparedWorkflow?: ConnectorWorkflowRecord
}

export async function runConnectorAuthoringValidation(input: ConnectorAuthoringInput) {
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
    return {
      success: false as const,
      report: { code: manifest, issues, failurePhase: 'construire' as const }
    }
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
        failurePhase: 'construire' as const,
        issues: missing,
        portal: { orderRequirements: connectorObservedOrderRequirements(evidence()) }
      }
    }
  }
  const digest = connectorWorkflowDigest(manifest)
  const receipt = testedPrograms.get(input.scopeKey)
  const workflow = input.preparedWorkflow
  const { checked, priorRecipe, saved, tests } = connectorWorkflowFixtureState(
    workflow,
    digest,
    receipt,
    input.tests ?? []
  )
  const phase = input.mode === 'delivery' && input.workflow ? 'portail' : input.phase
  if (phase === 'portail' && !priorRecipe) {
    return {
      success: false as const,
      report: {
        status: 'waiting',
        code: 'workflow-prerequisite-required',
        blockedBy: ['recette-fictive']
      }
    }
  }
  const failed =
    phase === 'portail'
      ? undefined
      : await checkConnectorWorkflowFixtures(
          manifest,
          tests,
          checked,
          input.current,
          Boolean(workflow)
        )
  if (failed) {
    testedPrograms.delete(input.scopeKey)
    return {
      success: false as const,
      report: {
        code: 'program-test-failed',
        failurePhase: 'recette-fictive' as const,
        role: failed.role,
        testedRoles: [...checked],
        diagnostic: connectorRecipeDiagnostic(failed.error, 'program')
      }
    }
  }
  if (!input.current()) {
    return changed()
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
        failurePhase: 'recette-fictive' as const,
        status: 'waiting',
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
        status: 'waiting',
        failurePhase: 'recette-portail' as const,
        next: 'Appelle tester_manifeste_connecteur avec panierReel:true pour vérifier et rétablir le panier réel avant livraison.'
      }
    }
  }
  let recipe
  try {
    recipe =
      phase === 'portail' && input.mode !== 'delivery' && priorRecipe
        ? priorRecipe
        : await runPegolottiConnectorRecipe(manifest)
    saved.recipe = recipe
  } catch (error) {
    return {
      success: false as const,
      report: {
        code: 'recipe-failed',
        failurePhase: 'recette-fictive' as const,
        testedRoles: [...checked],
        diagnostic: connectorRecipeDiagnostic(error, 'protocol')
      }
    }
  }
  if (!input.current()) {
    return changed()
  }
  if (phase === 'fictive') {
    return {
      success: true as const,
      manifest,
      recipeProof: recipe,
      report: {
        status: 'fixtures-validated',
        source: 'fixture',
        programTests: { roles: [...checked], cases: tests.length }
      }
    }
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
    if (
      saved.cart &&
      saved.cart.accountKey !== live.accountKey &&
      workflow?.portal?.accountFingerprint !== connectorWorkflowDigest(live.accountKey)
    ) {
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
    if (phase === 'portail' && manifest.routes.cart && !saved.cart?.restored) {
      return {
        success: false as const,
        report: {
          status: 'waiting',
          code: 'live-cart-test-required',
          blockedBy: ['recette-portail']
        }
      }
    }
    return {
      success: true as const,
      manifest,
      recipeProof: recipe,
      accountFingerprint: connectorWorkflowDigest(live.accountKey),
      report: connectorWorkflowValidationReport({
        manifest,
        recipe,
        live,
        evidence: evidence(),
        documents: documents(),
        checked,
        tests: tests.length,
        cart: saved.cart
      })
    }
  } catch (error) {
    return {
      success: false as const,
      report: { code: 'portal-read-failed', diagnostic: connectorRecipeDiagnostic(error, 'portal') }
    }
  }
}
