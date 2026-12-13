import { withPegolottiDatabaseAuthority } from '../pegolotti/database-worker/pegolotti-database-authority'
import { z } from 'zod'
import {
  PEGOLOTTI_LOG_OPERATIONS,
  PEGOLOTTI_LOG_PERIOD_DAYS,
  PEGOLOTTI_LOG_RESOLUTIONS
} from '../../shared/pegolotti-logs'
import { pegolottiLiveSupplierIdSchema } from '../../shared/pegolotti-supplier-id-schema'
import type {
  CodexStructuredDynamicTool,
  CodexStructuredDynamicToolCall,
  CodexStructuredDynamicToolOrigin
} from '../codex/structured/tools/codex-structured-dynamic-tool'
import { readConnectorLifecycle } from '../pegolotti/connector-lifecycle'
import { PegolottiCandidateValidation } from '../pegolotti/maintenance-candidate-validation'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { mainProcessState as state } from './main-process-state'
import { pegolottiCodexMaintenanceOrigin } from './pegolotti-codex-maintenance-origin'
import { pegolottiPrincipalToolOrigin } from './pegolotti-codex-principal-origin'
import { pegolottiConnectorStoreForProfile } from './pegolotti-connector-activation'
import { inspectPegolottiConnectorCandidateInProfile } from './pegolotti-connector-request-ipc'
import {
  inspectPegolottiMaintenanceTask,
  openPegolottiMaintenanceTask,
  pegolottiMaintenanceContext,
  runPegolottiMaintenanceTask
} from './pegolotti-maintenance-operations'

type Current = () => boolean
type Scope = {
  profileId: string
  call(call: CodexStructuredDynamicToolCall): { isCurrent: Current; caller: () => Promise<unknown> }
}

const incidentQuery = z.strictObject({
  id: z.uuid().optional(),
  supplierId: pegolottiLiveSupplierIdSchema.optional(),
  operation: z.enum(PEGOLOTTI_LOG_OPERATIONS).optional(),
  periodDays: z.literal(PEGOLOTTI_LOG_PERIOD_DAYS).optional(),
  resolution: z
    .enum(PEGOLOTTI_LOG_RESOLUTIONS)
    .optional()
    .describe('open : incidents encore actifs ; resolved : incidents réglés par une réussite.'),
  offset: z.int().min(0).max(40_000).optional()
})
const incidentTarget = z.strictObject({ incident: z.uuid() })
const connectorTask = z.strictObject({ tache: z.string().regex(/^task_[a-f0-9]{12}$/u) })
const connectorSupplier = z.strictObject({ fournisseur: pegolottiLiveSupplierIdSchema })

const stale = 'Cette conversation ou ce profil a changé. Relance la demande.'

function operationTool<S extends z.ZodType>(
  scope: Scope,
  name: string,
  description: string,
  schema: S,
  run: (input: z.infer<S>, isCurrent: Current) => unknown,
  expertOnly = false
): CodexStructuredDynamicTool {
  return {
    descriptor: { name, description, inputSchema: z.toJSONSchema(schema) },
    async invoke(call) {
      const parsed = schema.safeParse(call.arguments)
      if (!parsed.success) {
        return { success: false, text: 'Précise le dossier ou le fournisseur à consulter.' }
      }
      const { isCurrent: hasOrigin, caller } = scope.call(call)
      const verifiedExpert = () => state.store?.getSettings().pegolottiExpertMode === true
      const isCurrent = () => hasOrigin() && (!expertOnly || verifiedExpert())
      if (expertOnly && !verifiedExpert()) {
        return {
          success: false,
          text: 'Cette action de maintenance est disponible en mode Expert.'
        }
      }
      try {
        if (!isCurrent() || !(await caller()) || !isCurrent()) {
          return { success: false, text: stale }
        }
        const result = await withPegolottiDatabaseAuthority(
          () => {
            if (!isCurrent()) {
              throw new Error(stale)
            }
          },
          () => run(parsed.data, isCurrent)
        )
        return isCurrent()
          ? { success: true, text: JSON.stringify(result) }
          : { success: false, text: stale }
      } catch {
        return {
          success: false,
          text: isCurrent()
            ? 'Ce dossier ou la coordination de maintenance est indisponible.'
            : stale
        }
      }
    }
  }
}

export function pegolottiCodexMaintenanceTools(
  runtime: OrcaRuntimeService,
  getLogs: () => PegolottiLogStore
) {
  const validator = new PegolottiCandidateValidation()
  return async (
    origin: CodexStructuredDynamicToolOrigin
  ): Promise<readonly CodexStructuredDynamicTool[]> => {
    const principal = pegolottiPrincipalToolOrigin(runtime, origin)
    const coordinator = principal
      ? undefined
      : await pegolottiCodexMaintenanceOrigin(runtime, getLogs, origin)
    const scope = principal ?? coordinator
    if (!scope) {
      return []
    }
    const { profileId } = scope
    const tools: CodexStructuredDynamicTool[] = []
    if (principal || coordinator?.role === 'connectors') {
      tools.push(
        operationTool(
          scope,
          'consulter_recette_connecteur',
          'Consulte une fois le résultat ou l’avancement de la recette d’un connecteur créé pour ce profil. Le compte rendu de l’ouvrier te réveille à la fin : ne la reconsulte pas en boucle.',
          connectorTask,
          ({ tache }, isCurrent) =>
            inspectPegolottiConnectorCandidateInProfile(
              runtime,
              profileId,
              getLogs(),
              tache,
              validator,
              isCurrent
            )
        ),
        operationTool(
          scope,
          'consulter_version_connecteur',
          'Indique si le connecteur est actif ou archivé et si une version précédente est disponible.',
          connectorSupplier,
          async ({ fournisseur }) => {
            const version = await readConnectorLifecycle(
              pegolottiConnectorStoreForProfile(profileId),
              {
                profileId,
                supplierId: fournisseur
              }
            )
            return version
              ? {
                  status: version.status,
                  previousAvailable: version.status === 'active' && Boolean(version.previous)
                }
              : { status: 'unavailable' }
          }
        )
      )
    }
    if (principal || coordinator?.role === 'maintenance') {
      const context = (incident: string, current: Current) =>
        pegolottiMaintenanceContext(runtime, profileId, getLogs(), incident, current)
      tools.push(
        operationTool(
          scope,
          'consulter_incidents_pegolotti',
          'Retrouve les incidents de maintenance dans Logs par fournisseur, opération ou période. Résume les incidents en langage courant.',
          incidentQuery,
          async (filters) => {
            const { items, hasMore } = await getLogs().list({ ...filters, category: 'incident' })
            return {
              hasMore,
              incidents: items.map(
                ({
                  id,
                  supplierId,
                  operation,
                  code,
                  firstAt,
                  lastAt,
                  occurrences,
                  resolvedAt
                }) => ({
                  id,
                  supplierId,
                  operation,
                  code,
                  firstAt,
                  lastAt,
                  occurrences,
                  resolvedAt: resolvedAt ?? null
                })
              )
            }
          }
        ),
        operationTool(
          scope,
          'ouvrir_tache_incident',
          'Ouvre la tâche native d’un incident précis retrouvé dans Logs. Réutilise la tâche déjà ouverte.',
          incidentTarget,
          async ({ incident }, current) =>
            openPegolottiMaintenanceTask(await context(incident, current))
        ),
        operationTool(
          scope,
          'lancer_diagnostic_incident',
          'À la demande explicite du restaurateur, démarre la tâche de diagnostic dans l’espace autorisé, comme le bouton de Logs en mode Expert. Les mises à jour suivent le parcours signé habituel.',
          incidentTarget,
          async ({ incident }, current) =>
            runPegolottiMaintenanceTask(await context(incident, current)),
          true
        ),
        operationTool(
          scope,
          'inspecter_correctif_incident',
          'Inspecte le correctif candidat de la tâche exacte, avec la même vérification que Logs en mode Expert.',
          incidentTarget,
          async ({ incident }, current) =>
            inspectPegolottiMaintenanceTask(await context(incident, current), validator),
          true
        )
      )
    }
    return tools
  }
}
