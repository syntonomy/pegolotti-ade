import type { AwaitableDatabaseMethods } from './database-worker/pegolotti-database-protocol'
import type { PegolottiConnectorActivationStore } from './database-worker/connector-storage-client'
import type { readPegolottiConnectorTaskRequest } from './connector-onboarding'
import { connectorProgramRoles } from '../../shared/pegolotti-connector-program'
import { inspectConnectorAuthoringManifest } from './connector-candidate-manifest'
import { runPegolottiConnectorRecipe } from './connector-recipe'
import { connectorRecipeDiagnostic } from './connector-recipe-diagnostic'
import { getConnectorPortalDiscovery } from './connector-portal-onboarding'
import { connectorObservedDocumentIssues } from './connector-observed-documents'
import {
  connectorObservedCapabilityIssues,
  connectorObservedOrderRequirementReport
} from './connector-observed-capabilities'
import { connectorDeliveryTermsSourceIssues } from './connector-delivery-terms-evidence'
import { pegolottiConnectorIdForOrigin } from './connector-activation-record'
import type { ConnectorProgramTest } from './connector-program-recipe'
import {
  checkConnectorWorkflowFixtures,
  connectorWorkflowFixtureState,
  connectorAuthoringTestReceipts as testedPrograms
} from './connector-workflow-fixtures'
import { connectorWorkflowDigest } from './connector-workflow-plan'
import type { ConnectorWorkflowRecord } from '../../shared/pegolotti-connector-workflow'
import type { ConnectorWorkflowBinding } from './connector-workflow-authoring'
import { readConnectorWorkflowLiveProof } from './connector-workflow-live-proof'
import {
  connectorWorkflowValidationReport,
  connectorAuthoringChanged as changed
} from './connector-workflow-validation-report'
import { probeConnectorLiveCart } from './connector-live-cart-probe'
import { connectorLiveCartProbeFailureReport } from './connector-live-cart-probe-failure'
import type { VerifiedConnectorLiveCatalogue } from './connector-live-cart-catalogue'
import { connectorCartProbeJournalForInput } from './connector-cart-probe-journal'
import { connectorCheckoutQualificationFailure } from './connector-checkout-qualification-gate'
type Store = AwaitableDatabaseMethods<Pick<PegolottiConnectorActivationStore, 'activeDelivery'>>
export type ConnectorAuthoringInput = {
  blob: string
  profileId: string
  request: NonNullable<ReturnType<typeof readPegolottiConnectorTaskRequest>>
  store: Store
  scopeKey: string
  current: () => boolean
  tests?: ConnectorProgramTest[]
  mode: 'test' | 'delivery'
  liveCart?: boolean
  phase?: 'fictive' | 'portail'
  workflow?: ConnectorWorkflowBinding
  preparedWorkflow?: ConnectorWorkflowRecord
}

export async function runConnectorAuthoringValidation(
  input: ConnectorAuthoringInput,
  beforeCartProbe?: () => Promise<unknown>
) {
  if (!input.current()) {
    return changed()
  }
  const inspected = await inspectConnectorAuthoringManifest(input)
  if (inspected.rejected) {
    return inspected.rejected
  }
  const { manifest } = inspected
  const discovery = getConnectorPortalDiscovery(input.profileId, input.request.taskId)
  const evidence = () =>
    discovery?.origin === manifest.origin ? discovery.readCapabilityRequirements() : []
  const documents = () =>
    discovery?.origin === manifest.origin ? discovery.readDocumentRequirements() : undefined
  // Repairs keep delivery sources the active connector already proved.
  const active =
    discovery?.origin === manifest.origin && (input.request.repair || input.request.nextVersion)
      ? await input.store.activeDelivery(
          input.request.repair?.supplierId ?? pegolottiConnectorIdForOrigin(manifest.origin)
        )
      : null
  const omitted = () => [
    ...connectorObservedDocumentIssues(manifest, documents()),
    ...connectorObservedCapabilityIssues(manifest, evidence()),
    ...(discovery?.origin === manifest.origin
      ? connectorDeliveryTermsSourceIssues(
          manifest,
          [
            ...(input.preparedWorkflow?.observedPaths ?? []),
            ...evidence().map(({ source }) => source)
          ],
          active && 'deliveryTerms' in active.manifest ? active.manifest.deliveryTerms : undefined
        )
      : [])
  ]
  const missing = omitted()
  if (missing.length) {
    return {
      success: false as const,
      report: {
        code: 'manifest-invalid',
        failurePhase: 'construire' as const,
        issues: missing,
        portal: { orderRequirements: connectorObservedOrderRequirementReport(evidence()) }
      }
    }
  }
  const { checked, priorRecipe, saved, tests } = connectorWorkflowFixtureState(
    input.preparedWorkflow,
    connectorWorkflowDigest(manifest),
    testedPrograms.get(input.scopeKey),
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
          Boolean(input.preparedWorkflow)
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
  const untested =
    manifest.version === 1
      ? connectorProgramRoles.filter((role) => manifest.programs?.[role] && !checked.has(role))
      : []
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
  const cartFailure = connectorCheckoutQualificationFailure(manifest, saved.cart, input, phase)
  if (cartFailure) {
    return cartFailure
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
    let catalogue: VerifiedConnectorLiveCatalogue | undefined
    const { live, verifiedAt } = await readConnectorWorkflowLiveProof(
      input,
      manifest,
      recipe,
      (verified) => {
        catalogue = verified
      }
    )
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
          portal: { orderRequirements: connectorObservedOrderRequirementReport(evidence(), live) }
        }
      }
    }
    if (
      saved.cart &&
      saved.cart.accountKey !== live.accountKey &&
      input.preparedWorkflow?.portal?.accountFingerprint !==
        connectorWorkflowDigest(live.accountKey)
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
        await beforeCartProbe?.()
        saved.cart = await probeConnectorLiveCart(
          input.profileId,
          manifest,
          input.current,
          catalogue,
          undefined,
          connectorCartProbeJournalForInput(input, manifest)
        )
      } catch (error) {
        testedPrograms.delete(input.scopeKey)
        return {
          success: false as const,
          report: connectorLiveCartProbeFailureReport(error, live.catalogueRead)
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
    if (saved.cart?.checkout) {
      live.checkout = saved.cart.checkout
    }
    return {
      success: true as const,
      manifest,
      recipeProof: { ...recipe, liveRead: live },
      accountFingerprint: connectorWorkflowDigest(live.accountKey),
      portalVerifiedAt: verifiedAt,
      cartVerifiedAt: saved.cart?.verifiedAt,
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
