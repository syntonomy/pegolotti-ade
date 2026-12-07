import { z } from 'zod'
import { translateMain } from '../i18n/main-i18n'
import type { AsyncCodexStructuredDynamicToolResolver } from '../codex/structured/tools/codex-structured-dynamic-tool'
import {
  inspectConnectorCandidateManifest,
  type ConnectorManifestIssue
} from '../pegolotti/connector-candidate-manifest'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { pegolottiConnectorStoreForProfile } from './pegolotti-connector-activation'
import { pegolottiCodexConnectorWorkerOrigin } from './pegolotti-codex-connector-worker-origin'
import { createPegolottiWorkerReportTool } from './pegolotti-codex-worker-report-tool'
import { withPegolottiDatabaseAuthority } from '../pegolotti/database-worker/pegolotti-database-authority'
import { connectorAuthoringSeed } from '../pegolotti/connector-authoring-seed'
import { runPegolottiConnectorRecipe } from '../pegolotti/connector-recipe'
import {
  PEGOLOTTI_CONNECTOR_ADAPTER_RECIPE,
  PEGOLOTTI_CONNECTOR_CHECKOUT_RECIPE,
  PEGOLOTTI_CONNECTOR_PRESTASHOP_READONLY_RECIPE
} from '../../shared/pegolotti-connector-checklist'
import { getConnectorPortalDiscovery } from '../pegolotti/connector-portal-onboarding'
import { connectorObservedDocumentIssues } from '../pegolotti/connector-observed-documents'

const input = z.strictObject({
  manifeste: z
    .string()
    .min(1)
    .max(32 * 1024)
})

export function pegolottiCodexConnectorDeliveryTool(
  runtime: OrcaRuntimeService,
  getLogs: () => PegolottiLogStore
): AsyncCodexStructuredDynamicToolResolver {
  return async (origin) => {
    const own = await pegolottiCodexConnectorWorkerOrigin(runtime, getLogs, origin)
    if (!own || own.request.repair?.diagnosis) {
      return
    }
    return {
      descriptor: {
        name: 'livrer_manifeste_connecteur',
        get description() {
          return translateMain(
            'pegolotti.startup.connectorNative.deliveryDescription',
            'Deliver this task’s connector JSON after observing the portal. Use the contract without login credentials, cookies or tokens. ADE runs the fixture recipe and stores the accepted delivery immutably. No file, shell command or Git commit is needed. After acceptance, report with worker_done. Activation requires successful task completion and all activation checks.'
          )
        },
        inputSchema: z.toJSONSchema(input)
      },
      async invoke(call) {
        const parsed = input.safeParse(call.arguments)
        const scope = await pegolottiCodexConnectorWorkerOrigin(runtime, getLogs, origin)
        const current = () =>
          !call.signal.aborted &&
          call.sessionId === origin.sessionId &&
          call.workspaceId === origin.workspaceId &&
          call.fence === origin.fence &&
          scope?.isCurrent() === true &&
          runtime.getOrchestrationDb().getTask(scope.request.taskId)?.status === 'dispatched'
        if (
          !parsed.success ||
          !scope ||
          !current() ||
          Buffer.byteLength(parsed.data.manifeste) > 32 * 1024
        ) {
          return {
            success: false,
            text: JSON.stringify({ code: 'connector_delivery_unavailable' })
          }
        }
        const store = pegolottiConnectorStoreForProfile(scope.profileId)
        let issues: ConnectorManifestIssue[] | undefined
        const manifest = await inspectConnectorCandidateManifest(
          parsed.data.manifeste,
          scope.request,
          store,
          (details) => {
            issues = details
          }
        )
        if (typeof manifest === 'string') {
          return {
            success: false,
            text: JSON.stringify({ code: manifest, ...(issues && { issues }) })
          }
        }
        const documentIssues = () => {
          const discovery = getConnectorPortalDiscovery(scope.profileId, scope.request.taskId)
          return connectorObservedDocumentIssues(
            manifest,
            discovery?.origin === manifest.origin ? discovery.readDocumentRequirements() : undefined
          )
        }
        let omitted = documentIssues()
        if (omitted.length) {
          return {
            success: false,
            text: JSON.stringify({ code: 'manifest-invalid', issues: omitted })
          }
        }
        try {
          await runPegolottiConnectorRecipe(manifest)
        } catch {
          return { success: false, text: JSON.stringify({ code: 'recipe-failed' }) }
        }
        if (!current()) {
          return { success: false, text: JSON.stringify({ code: 'connector_delivery_changed' }) }
        }
        omitted = documentIssues()
        if (omitted.length) {
          return {
            success: false,
            text: JSON.stringify({ code: 'manifest-invalid', issues: omitted })
          }
        }
        const sha256 = await withPegolottiDatabaseAuthority(
          () => {
            if (!current()) {
              throw new Error('Cette tentative de connecteur a changé avant sa livraison.')
            }
          },
          () =>
            store.stageNativeCandidate({
              taskId: scope.request.taskId,
              dispatchId: scope.dispatchId,
              sessionId: scope.workerSessionId,
              blob: JSON.stringify(manifest)
            })
        )
        if (!current()) {
          return { success: false, text: JSON.stringify({ code: 'connector_delivery_changed' }) }
        }
        return {
          success: true,
          text: JSON.stringify({
            status: 'candidate-recorded',
            source: 'native-manifest',
            sha256,
            activation: 'after-worker-done-and-recipe'
          })
        }
      }
    }
  }
}

export function pegolottiCodexConnectorContractTool(
  runtime: OrcaRuntimeService,
  getLogs: () => PegolottiLogStore
): AsyncCodexStructuredDynamicToolResolver {
  return async (origin) => {
    if (!(await pegolottiCodexConnectorWorkerOrigin(runtime, getLogs, origin))) {
      return
    }
    return {
      descriptor: {
        name: 'consulter_contrat_connecteur',
        get description() {
          return translateMain(
            'pegolotti.startup.connectorNative.contractDescription',
            'Read the JSON schema and fictional examples for this connector task. Adapt routes and capabilities to portal observations, then deliver the JSON with livrer_manifeste_connecteur.'
          )
        },
        inputSchema: z.toJSONSchema(z.strictObject({}))
      },
      async invoke(call) {
        const scope = await pegolottiCodexConnectorWorkerOrigin(runtime, getLogs, origin)
        if (
          call.signal.aborted ||
          call.sessionId !== origin.sessionId ||
          call.workspaceId !== origin.workspaceId ||
          call.fence !== origin.fence ||
          !scope?.isCurrent()
        ) {
          return {
            success: false,
            text: JSON.stringify({ code: 'connector_contract_unavailable' })
          }
        }
        const seed = connectorAuthoringSeed(scope.profileId)
        return {
          success: true,
          text: JSON.stringify({
            schema: JSON.parse(seed['connector.schema.json']!),
            instructions: [
              PEGOLOTTI_CONNECTOR_ADAPTER_RECIPE,
              PEGOLOTTI_CONNECTOR_CHECKOUT_RECIPE,
              'Conserve les commandes du portail dès que leur historique a été vérifié, et l’import automatique des factures dès qu’un PDF a été vérifié. Un échec de recette demande de corriger l’adaptateur ou de signaler la capacité manquante ; il n’autorise pas à supprimer une capacité observée pour terminer la tâche. Le mode catalogue seul est refusé lorsque les documents du portail ont été vérifiés.',
              PEGOLOTTI_CONNECTOR_PRESTASHOP_READONLY_RECIPE
            ].join('\n\n'),
            examples: [
              JSON.parse(seed['connector-json.example.json']!),
              JSON.parse(seed['connector-odoo.example.json']!),
              JSON.parse(seed['connector-prestashop-readonly.example.json']!)
            ]
          })
        }
      }
    }
  }
}

export function pegolottiCodexConnectorWorkerReportTool(
  runtime: OrcaRuntimeService,
  getLogs: () => PegolottiLogStore
): AsyncCodexStructuredDynamicToolResolver {
  return async (origin) => {
    const scope = await pegolottiCodexConnectorWorkerOrigin(runtime, getLogs, origin)
    if (!scope) {
      return
    }
    return createPegolottiWorkerReportTool(runtime, origin, () => {
      if (!scope.isCurrent()) {
        throw new Error('Cette tentative de connecteur a changé.')
      }
    })
  }
}
