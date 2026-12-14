import { z } from 'zod'
import { translateMain } from '../i18n/main-i18n'
import type { AsyncCodexStructuredDynamicToolResolver } from '../codex/structured/tools/codex-structured-dynamic-tool'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { pegolottiConnectorStoreForProfile } from './pegolotti-connector-activation'
import { pegolottiCodexConnectorWorkerOrigin } from './pegolotti-codex-connector-worker-origin'
import { createPegolottiWorkerReportTool } from './pegolotti-codex-worker-report-tool'
import { withPegolottiDatabaseAuthority } from '../pegolotti/database-worker/pegolotti-database-authority'
import { connectorAuthoringSeed } from '../pegolotti/connector-authoring-seed'
import { validateConnectorAuthoring } from '../pegolotti/connector-workflow-validation'
import { connectorRepairScopeIssues } from '../pegolotti/connector-repair-scope'
import { invoiceLayoutParsesStored } from './pegolotti-codex-connector-invoice-text-tool'
import {
  connectorSkillSteps,
  connectorSkillMissions,
  readConnectorWorkerGuide
} from './pegolotti-codex-connector-workflow'
import { PEGOLOTTI_CONNECTOR_MANIFEST_MAX_BYTES } from '../../shared/pegolotti-connector-program'
import {
  CONNECTOR_PROGRAM_AUTHORING_INSTRUCTIONS,
  CONNECTOR_PROGRAM_AUTHORING_EXAMPLE,
  CONNECTOR_PROGRAM_TEST_EXAMPLE,
  CONNECTOR_PROGRAM_ROLE_EXAMPLES
} from '../pegolotti/connector-program-authoring'
import { connectorProgramOutputSchemas } from '../pegolotti/connector-program-recipe'
import { connectorPrestaShopAuthoringExample } from '../pegolotti/connector-prestashop-authoring-example'
import {
  PEGOLOTTI_CONNECTOR_ADAPTER_RECIPE,
  PEGOLOTTI_CONNECTOR_CHECKOUT_RECIPE,
  PEGOLOTTI_CONNECTOR_PRESTASHOP_READONLY_RECIPE
} from '../../shared/pegolotti-connector-checklist'

const input = z.strictObject({
  manifeste: z.string().min(1).max(PEGOLOTTI_CONNECTOR_MANIFEST_MAX_BYTES)
})
const contractInput = z.strictObject({
  etape: z.enum(connectorSkillSteps).optional(),
  mission: z.enum(connectorSkillMissions).optional(),
  brouillon: z.boolean().optional()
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
            'pegolotti.startup.connectorNative.deliveryDescriptionWithValidation',
            'Deliver this task’s connector JSON after observing the portal. Use the contract without login credentials, cookies or tokens. Run tester_manifeste_connecteur first for every script and fix its diagnostics. ADE verifies fixtures and authenticated reads, then stores the accepted delivery immutably. No file, shell command or Git commit is needed. After acceptance, report with worker_done. Activation requires successful task completion and all activation checks.'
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
          Buffer.byteLength(parsed.data.manifeste) > PEGOLOTTI_CONNECTOR_MANIFEST_MAX_BYTES
        ) {
          return {
            success: false,
            text: JSON.stringify({ code: 'connector_delivery_unavailable' })
          }
        }
        const store = pegolottiConnectorStoreForProfile(scope.profileId)
        const validated = await validateConnectorAuthoring({
          blob: parsed.data.manifeste,
          profileId: scope.profileId,
          request: scope.request,
          store,
          scopeKey: JSON.stringify([
            scope.profileId,
            scope.request.taskId,
            scope.dispatchId,
            scope.workerSessionId
          ]),
          current,
          mode: 'delivery',
          workflow: {
            store,
            owner: {
              dispatchId: scope.dispatchId,
              sessionId: scope.workerSessionId,
              fence: origin.fence
            }
          }
        })
        if (!validated.success) {
          return { success: false, text: JSON.stringify(validated.report) }
        }
        const { manifest } = validated
        const { repair } = scope.request
        const outOfScope = await connectorRepairScopeIssues(repair, manifest, {
          observedPaths:
            (await store.readWorkflow(scope.request.taskId, scope.request.origin))?.observedPaths ??
            [],
          readsStoredInvoice: async (layout, aliases) =>
            !!repair &&
            invoiceLayoutParsesStored(scope.profileId, repair.supplierId, layout, aliases)
        })
        if (outOfScope.length) {
          return {
            success: false,
            text: JSON.stringify({
              code: 'manifest-invalid',
              failurePhase: 'construire',
              issues: outOfScope
            })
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
            activation: 'after-worker-done-and-recipe',
            validation: validated.report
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
    const initial = await pegolottiCodexConnectorWorkerOrigin(runtime, getLogs, origin, {
      allowCompleted: true
    })
    if (!initial) {
      return
    }
    return {
      descriptor: {
        name: 'consulter_contrat_connecteur',
        get description() {
          return translateMain(
            'pegolotti.startup.connectorNative.contractDescription',
            'Load the principal connector mission, saved draft and current progress. Select etape for its detailed skill; construire and recette-fictive include the JSON schema and examples. Select mission:quantites for the quantity examination procedure.'
          )
        },
        inputSchema: z.toJSONSchema(contractInput)
      },
      async invoke(call) {
        const selection = contractInput.safeParse(call.arguments)
        const scope = await pegolottiCodexConnectorWorkerOrigin(runtime, getLogs, origin, {
          allowCompleted: true
        })
        if (
          !selection.success ||
          call.signal.aborted ||
          call.sessionId !== origin.sessionId ||
          call.workspaceId !== origin.workspaceId ||
          call.fence !== origin.fence ||
          !scope?.isCurrent() ||
          !scope.isCoordinatorCurrent() ||
          scope.profileId !== initial.profileId ||
          scope.request.taskId !== initial.request.taskId ||
          scope.dispatchId !== initial.dispatchId
        ) {
          return {
            success: false,
            text: JSON.stringify({ code: 'connector_contract_unavailable' })
          }
        }
        const guide = await readConnectorWorkerGuide(
          scope,
          origin,
          selection.data.etape,
          selection.data.brouillon,
          selection.data.mission
        )
        if (
          selection.data.mission ||
          !selection.data.etape ||
          !['construire', 'recette-fictive'].includes(selection.data.etape)
        ) {
          return { success: true, text: JSON.stringify(guide) }
        }
        const seed = connectorAuthoringSeed(scope.profileId)
        const nativeExample = await connectorPrestaShopAuthoringExample()
        return {
          success: true,
          text: JSON.stringify({
            ...guide,
            schema: JSON.parse(seed['connector.schema.json']!),
            instructions: [
              PEGOLOTTI_CONNECTOR_ADAPTER_RECIPE,
              PEGOLOTTI_CONNECTOR_CHECKOUT_RECIPE,
              CONNECTOR_PROGRAM_AUTHORING_INSTRUCTIONS,
              'Conserve les commandes du portail dès que leur historique a été vérifié, et l’import automatique des factures dès qu’un PDF a été vérifié. Un échec de recette demande de corriger l’adaptateur ou de signaler la capacité manquante ; il n’autorise pas à supprimer une capacité observée pour terminer la tâche. Le mode catalogue seul est refusé lorsque les documents du portail ont été vérifiés.',
              PEGOLOTTI_CONNECTOR_PRESTASHOP_READONLY_RECIPE
            ].join('\n\n'),
            examples: [
              JSON.parse(seed['connector-json.example.json']!),
              JSON.parse(seed['connector-odoo.example.json']!),
              JSON.parse(seed['connector-prestashop-readonly.example.json']!),
              CONNECTOR_PROGRAM_AUTHORING_EXAMPLE,
              nativeExample.manifest
            ],
            programTestExample: CONNECTOR_PROGRAM_TEST_EXAMPLE,
            programTestExamples: [
              CONNECTOR_PROGRAM_TEST_EXAMPLE,
              nativeExample.orderConditionsTest
            ],
            nativeCartRecipe: nativeExample.nativeCartRecipe,
            programRoleExamples: CONNECTOR_PROGRAM_ROLE_EXAMPLES,
            programOutputs: Object.fromEntries(
              Object.entries(connectorProgramOutputSchemas).map(([role, schema]) => [
                role,
                z.toJSONSchema(schema, { io: 'input' })
              ])
            ),
            budgets: {
              manifestBytes: PEGOLOTTI_CONNECTOR_MANIFEST_MAX_BYTES,
              programSourceBytes: 64 * 1024,
              testCallBytes: 1024 * 1024
            }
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
