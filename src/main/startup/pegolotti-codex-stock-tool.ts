import { translateMain } from '../i18n/main-i18n'
import { z } from 'zod'
import { PEGOLOTTI_DELEGATE_STOCK_REPORT_TOOL } from '../../shared/pegolotti-supplier-chat'
import { runtimeBotChats } from '../bots/bot-chat-session'
import type { CodexStructuredDynamicToolResolver } from '../codex/structured/tools/codex-structured-dynamic-tool'
import { delegatePegolottiStockReport } from '../pegolotti/pegolotti-stock-delegation'
import { foldCatalogueText } from '../pegolotti/supplier-catalogue'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { prepareStocksAssistant } from './pegolotti-assistant-provisioning'
import { pegolottiPrincipalToolOrigin } from './pegolotti-codex-principal-origin'
import { requirePegolottiCommercialAccess } from './pegolotti-commercial-extension-access'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'

const reportInput = z.strictObject({
  article: z.string().trim().min(1).max(150),
  historique: z.boolean().optional()
})
const descriptor = {
  name: PEGOLOTTI_DELEGATE_STOCK_REPORT_TOOL,
  get description() {
    return translateMain(
      'pegolotti.startup.pegolotti.codex.stock.tool.5b16958e74',
      'Delegate reading the balance of a My Store item to the Stock Agent. Provide its identifier or exact name. Use historique to view movements. If multiple items match, present the choices to the person.'
    )
  },
  inputSchema: z.toJSONSchema(reportInput)
}
const refuse = (text: string) => ({ success: false, text })

export function pegolottiCodexStockTool(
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
        const input = reportInput.safeParse(call.arguments)
        if (!input.success) {
          return refuse('Indique le nom ou l’identifiant exact d’un article de Mon magasin.')
        }
        const { article, historique } = input.data
        const { isCurrent, requestId, caller } = scope.call(call)
        const expired = () => refuse('La conversation source a changé. Relance le suivi du stock.')
        if (!isCurrent()) {
          return expired()
        }
        try {
          const admitted = await caller()
          const principal = scope.principal()
          if (!admitted || !principal || !isCurrent()) {
            return expired()
          }
          const assertAccess = await requirePegolottiCommercialAccess('stocks', profileId).catch(
            () => null
          )
          if (!assertAccess) {
            return refuse('Active Stocks dans Extensions pour consulter le registre.')
          }
          const current = () => {
            assertAccess()
            return isCurrent()
          }
          if (!current()) {
            return expired()
          }
          const service = getPegolottiServiceForProfile(profileId)
          const exactId = z.uuid().safeParse(article).data
          const candidates = exactId ? [] : await service.restaurantStore.listProducts(article)
          const exactName = foldCatalogueText(article)
          const exactMatches = candidates.filter(
            ({ name }) => foldCatalogueText(name) === exactName
          )
          const productId = exactId ?? (exactMatches.length === 1 ? exactMatches[0]?.id : undefined)
          if (!productId) {
            return refuse(
              JSON.stringify({
                status: candidates.length ? 'choose-article' : 'not-found',
                articles: candidates.slice(0, 8).map(({ id, name, unit }) => ({ id, name, unit }))
              })
            )
          }
          const inventory = await service.commercialModules.readInventory(productId)
          const specialist = await prepareStocksAssistant(profileId)
          if (!current() || specialist.paused) {
            return refuse('L’Agent Stocks est indisponible pour cet article.')
          }
          await runtimeBotChats(runtime).ensure(specialist.id)
          const receipt = await delegatePegolottiStockReport(
            { runtime, profileId, isCurrentProfile: current },
            {
              caller: admitted,
              requestId,
              productId: inventory.productId,
              productName: inventory.name,
              history: historique === true,
              recipientBotId: specialist.id
            }
          )
          return {
            success: true,
            text: JSON.stringify({
              profileId,
              productId: inventory.productId,
              productName: inventory.name,
              delegatorName: principal.name,
              recipientName: specialist.name,
              ...receipt
            })
          }
        } catch {
          return refuse('Le stock demandé ou sa délégation est momentanément indisponible.')
        }
      }
    }
  }
}
