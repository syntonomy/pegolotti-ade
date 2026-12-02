import { z } from 'zod'
import {
  PEGOLOTTI_PREPARE_CONNECTOR_LIFECYCLE_TOOL,
  pegolottiConnectorLifecycleChatCardSchema,
  pegolottiConnectorLifecycleChatInput
} from '../../shared/pegolotti-connector-lifecycle-chat'
import { isPegolottiConnectorId, type PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { CodexStructuredDynamicToolResolver } from '../codex/structured/tools/codex-structured-dynamic-tool'
import { readConnectorLifecycle } from '../pegolotti/connector-lifecycle'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { mainProcessState as state } from './main-process-state'
import { pegolottiPrincipalToolOrigin } from './pegolotti-codex-principal-origin'
import { pegolottiConnectorStoreForProfile } from './pegolotti-connector-activation'
import { getPegolottiServiceForProfile } from './pegolotti-ipc'

const descriptor = {
  name: PEGOLOTTI_PREPARE_CONNECTOR_LIFECYCLE_TOOL,
  description:
    'Prépare la confirmation native pour archiver le connecteur d’un fournisseur ou le restaurer. Indique le nom exact du fournisseur. Pour un connecteur archivé, la restauration relance la recette d’installation. Pour un connecteur actif, elle vérifie et rétablit sa version précédente. Aucun changement ne se produit avant la confirmation du restaurateur. Présente le résultat avec le nom du fournisseur, sans identifiant technique.',
  inputSchema: z.toJSONSchema(pegolottiConnectorLifecycleChatInput)
}

const normalizeName = (name: string) =>
  name.normalize('NFKC').replaceAll('’', "'").trim().toLocaleLowerCase('fr')

function refused(text: string): { success: false; text: string } {
  return { success: false, text }
}

export function pegolottiCodexConnectorLifecycleTool(
  runtime: OrcaRuntimeService
): CodexStructuredDynamicToolResolver {
  return (origin) => {
    const principal = pegolottiPrincipalToolOrigin(runtime, origin)
    if (!principal) {
      return undefined
    }
    return {
      descriptor,
      async invoke(call) {
        const input = pegolottiConnectorLifecycleChatInput.safeParse(call.arguments)
        if (!input.success) {
          return refused(
            'Indique le nom du fournisseur et si tu veux archiver ou restaurer son connecteur.'
          )
        }
        const { isCurrent, caller } = principal.call(call)
        const { profileId } = principal
        const stale = 'Cette conversation a changé. Renvoie la demande depuis le profil actif.'
        try {
          if (!isCurrent() || !(await caller()) || !isCurrent()) {
            return refused(stale)
          }
          const registry = pegolottiConnectorStoreForProfile(profileId)
          const suppliers = new Map<PegolottiLiveSupplierId, string>(
            getPegolottiServiceForProfile(profileId)
              .supplierDirectory()
              .map(({ id, name }) => [id, name])
          )
          for (const { id, adapter } of registry.archived()) {
            suppliers.set(id, adapter.name)
          }
          const { action, fournisseur } = input.data
          const reference = normalizeName(fournisseur)
          const matches = Array.from(suppliers.entries()).filter(
            ([id, name]) => id === reference || normalizeName(name) === reference
          )
          const [match] = matches
          if (matches.length !== 1 || !match) {
            return refused('Précise le nom exact du fournisseur dans la liste Fournisseurs.')
          }
          const [supplierId, supplierName] = match
          const expected = readConnectorLifecycle(registry, { profileId, supplierId })
          if (!expected) {
            return refused('Ce connecteur est indisponible.')
          }
          if (
            action === 'archiver' &&
            (expected.status !== 'active' || !isPegolottiConnectorId(supplierId))
          ) {
            return refused('Seul un connecteur ajouté et actuellement actif peut être archivé.')
          }
          if (
            action === 'restaurer' &&
            expected.status === 'active' &&
            state.store?.getSettings().pegolottiExpertMode !== true
          ) {
            return refused('Le retour à une version précédente est disponible en mode Expert.')
          }
          if (action === 'restaurer' && expected.status === 'active' && !expected.previous) {
            return refused('Aucune version précédente compatible n’est disponible.')
          }
          if (!isCurrent()) {
            return refused(stale)
          }
          const card = pegolottiConnectorLifecycleChatCardSchema.parse({
            kind: 'connector-lifecycle',
            profileId,
            supplierId,
            supplierName,
            action,
            expected
          })
          return { success: true, text: JSON.stringify(card) }
        } catch {
          return refused(isCurrent() ? 'Ce connecteur est indisponible.' : stale)
        }
      }
    }
  }
}
