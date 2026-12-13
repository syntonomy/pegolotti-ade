import type { z } from 'zod'
import type {
  CodexStructuredDynamicToolCall,
  CodexStructuredDynamicToolOrigin
} from '../codex/structured/tools/codex-structured-dynamic-tool'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { pegolottiCodexConnectorWorkerOrigin } from './pegolotti-codex-connector-worker-origin'
import {
  connectorPortalCatalogueSelection,
  type connectorPortalToolInput
} from './pegolotti-codex-connector-portal-input'
import { pegolottiConnectorStoreForProfile } from './pegolotti-connector-activation'
import { invokeConnectorNativeActivation } from './pegolotti-codex-connector-native-activation'
import { checkpointConnectorPortalObservation } from './pegolotti-codex-connector-workflow-observation'
import { createSupplierConnector } from '../pegolotti/supplier-connectors'
import {
  createConnectorObservationSession,
  observeConnectorPortalPage
} from '../pegolotti/connector-portal-observation'
import { createConnectorPortalDiscovery } from '../pegolotti/connector-portal-discovery'
import { connectorRecipeDiagnostic } from '../pegolotti/connector-recipe-diagnostic'
import {
  ConnectorLiveCartProbeFailure,
  connectorLiveCartProbeFailureReport
} from '../pegolotti/connector-live-cart-probe-failure'
import { easyCmdCataloguePaths } from '../pegolotti/easycmd-catalogue-reader'

type Scope = NonNullable<Awaited<ReturnType<typeof pegolottiCodexConnectorWorkerOrigin>>>
const unavailable = {
  success: false,
  text: JSON.stringify({ code: 'connector_native_repair_unavailable' })
}

export async function invokeConnectorNativeRepair(
  runtime: OrcaRuntimeService,
  scope: Scope,
  origin: CodexStructuredDynamicToolOrigin,
  call: CodexStructuredDynamicToolCall,
  input: z.infer<typeof connectorPortalToolInput>
) {
  const repair = scope.request.repair
  if (
    !repair?.reviewId ||
    repair.diagnosis ||
    input.sitePublic ||
    input.connexion ||
    input.documentsPrestaShop ||
    input.pageRendue ||
    (input.commande !== undefined && input.commande !== true) ||
    scope.request.status !== 'dispatched'
  ) {
    return unavailable
  }
  const store = pegolottiConnectorStoreForProfile(scope.profileId)
  const revision = store.revision()
  const ownsCall = () =>
    !call.signal.aborted &&
    scope.isCurrent() &&
    runtime.getOrchestrationDb().getTask(scope.request.taskId, scope.request.runId)?.status ===
      'dispatched'
  const current = (ownMutation = false) =>
    ownsCall() &&
    scope.isCoordinatorCurrent(ownMutation) &&
    (store.revision() === revision || (ownMutation && store.revision() === revision + 1))
  const active = await store.activeDelivery(repair.supplierId)
  if (
    !current() ||
    !active ||
    active.dispatchId !== repair.replacesDispatchId ||
    active.manifest.version !== 4 ||
    active.manifest.origin !== scope.request.origin ||
    !active.verifiedAccountKey
  ) {
    return unavailable
  }
  const { session, adapter } = createSupplierConnector(scope.profileId, active.manifest, {
    passive: true
  })
  const observation = createConnectorObservationSession({
    profileId: scope.profileId,
    name: active.manifest.name,
    origin: active.manifest.origin,
    portal: scope.request.portal,
    passive: true,
    documentOnly: false
  })
  const close = () => {
    session.close()
    observation.session.close()
  }
  call.signal.addEventListener('abort', close, { once: true })
  try {
    if (
      !adapter.verifyAccount ||
      (await adapter.verifyAccount()) !== active.verifiedAccountKey ||
      !current()
    ) {
      return unavailable
    }
    const observed = await observeConnectorPortalPage(
      observation,
      scope.request.origin,
      observation.home,
      current
    )
    if (
      !current() ||
      !('evidence' in observed) ||
      observed.evidence.catalogueProtocol !== 'easycmd'
    ) {
      return unavailable
    }
    const discovery = createConnectorPortalDiscovery(
      observation,
      scope.request.origin,
      observed.evidence,
      () => current()
    )
    if (input.activer) {
      return (await invokeConnectorNativeActivation(scope, origin, current, ownsCall, discovery))
        .response
    }
    let evidence: unknown
    if (input.commande) {
      evidence = await discovery.readOrderDraftEvidence(current)
    } else if (connectorPortalCatalogueSelection(input)) {
      evidence = await discovery.readCatalogue(
        connectorPortalCatalogueSelection(input)!,
        current,
        active.verifiedAccountKey
      )
    } else if (input.commandes) {
      evidence = await discovery.readOrderEvidence(
        input.commandes === 'en-attente' ? 'pending' : 'validated',
        current,
        input.renouveler
      )
    } else if (input.factures) {
      evidence = await discovery.readInvoiceEvidence(current, input.renouveler)
    } else if (input.script) {
      await discovery.readEvidence(easyCmdCataloguePaths.preparation, current)
      evidence = await discovery.readScript(input.script, current, input.scriptOffset)
    } else {
      evidence = await discovery.readEvidence(input.chemin, current)
    }
    if (!current()) {
      return unavailable
    }
    await checkpointConnectorPortalObservation(scope, origin, input, evidence, {
      authenticated: true
    })
    return current() ? { success: true, text: JSON.stringify(evidence) } : unavailable
  } catch (error) {
    return current()
      ? {
          success: false,
          text: JSON.stringify(
            error instanceof ConnectorLiveCartProbeFailure
              ? connectorLiveCartProbeFailureReport(error)
              : {
                  code: 'connector_native_repair_failed',
                  diagnostic: connectorRecipeDiagnostic(error, 'portal')
                }
          )
        }
      : unavailable
  } finally {
    call.signal.removeEventListener('abort', close)
    close()
  }
}
