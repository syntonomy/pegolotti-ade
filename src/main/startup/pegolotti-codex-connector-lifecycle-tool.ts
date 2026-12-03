import { translateMain } from '../i18n/main-i18n'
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
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'

const descriptor = {
  name: PEGOLOTTI_PREPARE_CONNECTOR_LIFECYCLE_TOOL,
  get description() {
    return translateMain(
      'pegolotti.startup.pegolotti.codex.connector.lifecycle.tool.c4406180b3',
      "Prepare native confirmation to archive or restore a supplier's connector. Specify the exact supplier name. For an archived connector, restoration reruns the installation checks. For an active connector, it verifies and restores the previous version. Nothing changes before the restaurant owner confirms. Present the result with the supplier name, without technical identifiers."
    )
  },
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
          for (const { id, adapter } of await registry.archived()) {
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
          const expected = await readConnectorLifecycle(registry, { profileId, supplierId })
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
