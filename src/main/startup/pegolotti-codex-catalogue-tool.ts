import { translateMain } from '../i18n/main-i18n'
import { z } from 'zod'
import { hasPegolottiSupplierReadAccess } from '../../shared/bots/pegolotti-supplier-access'
import {
  PEGOLOTTI_DELEGATE_CATALOGUE_SEARCH_TOOL,
  pegolottiCatalogueSearchInput
} from '../../shared/pegolotti-catalogue-search'
import { runtimeBotChats } from '../bots/bot-chat-session'
import type { CodexStructuredDynamicToolResolver } from '../codex/structured/tools/codex-structured-dynamic-tool'
import { delegatePegolottiCatalogueSearch } from '../pegolotti/pegolotti-catalogue-delegation'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { prepareSuppliersAssistant } from './pegolotti-assistant-provisioning'
import { pegolottiPrincipalToolOrigin } from './pegolotti-codex-principal-origin'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'

const descriptor = {
  name: PEGOLOTTI_DELEGATE_CATALOGUE_SEARCH_TOOL,
  get description() {
    return translateMain(
      'pegolotti.startup.pegolotti.codex.catalogue.tool.23470a7c30',
      'Delegate the search for products by name or reference in a saved catalogue to the Supplier Agent. The report cites the collected availability, dated price and format seen in Catalogue.'
    )
  },
  inputSchema: z.toJSONSchema(pegolottiCatalogueSearchInput)
}

export function pegolottiCodexCatalogueTool(
  runtime: OrcaRuntimeService
): CodexStructuredDynamicToolResolver {
  return (origin) => {
    const scope = pegolottiPrincipalToolOrigin(runtime, origin)
    if (!scope) {
      return undefined
    }
    const { profileId } = scope
    return {
      descriptor,
      async invoke(call) {
        const input = pegolottiCatalogueSearchInput.safeParse(call.arguments)
        const refused = (text: string) => ({ success: false, text })
        if (!input.success) {
          return refused(
            'Indique le fournisseur et, si elle est connue, la référence à rechercher.'
          )
        }
        const { fournisseur: supplierId } = input.data
        const { isCurrent, caller, requestId } = scope.call(call)
        const expired = () => refused('La conversation source a changé. Relance la recherche.')
        if (!isCurrent()) {
          return expired()
        }
        const principal = scope.principal()
        if (!principal || !hasPegolottiSupplierReadAccess(principal, supplierId)) {
          return refused('Autorise la lecture de ce fournisseur pour l’Assistant Pegolotti.')
        }
        try {
          const admitted = await caller()
          if (!admitted || !isCurrent()) {
            return expired()
          }
          const service = getPegolottiServiceForProfile(profileId)
          const current = () => isCurrent() && service.liveSupplierIds().includes(supplierId)
          if (!current()) {
            return refused('Le catalogue de ce fournisseur est indisponible.')
          }
          const specialist = await prepareSuppliersAssistant(profileId)
          if (!current()) {
            return expired()
          }
          if (specialist.paused || !hasPegolottiSupplierReadAccess(specialist, supplierId)) {
            return refused(
              'Vérifie la disponibilité et l’accès fournisseur de l’Agent Fournisseurs.'
            )
          }
          await runtimeBotChats(runtime).ensure(specialist.id)
          const receipt = await delegatePegolottiCatalogueSearch(
            { runtime, profileId, isCurrentProfile: current },
            { caller: admitted, requestId, search: input.data, recipientBotId: specialist.id }
          )
          return {
            success: true,
            text: JSON.stringify({
              profileId,
              supplierId,
              supplierName: service.supplierName(supplierId),
              delegatorName: principal.name,
              recipientName: specialist.name,
              ...receipt
            })
          }
        } catch {
          return refused('La délégation Catalogue est momentanément indisponible.')
        }
      }
    }
  }
}
