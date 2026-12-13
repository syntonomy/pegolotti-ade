import { isPegolottiAssistantPermissionMode } from '../../shared/bots/pegolotti-assistant-permissions'
import { translateMain } from '../i18n/main-i18n'
import { z } from 'zod'
import { hasPegolottiSupplierReadAccess } from '../../shared/bots/pegolotti-supplier-access'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { getPegolottiAssistantModule } from '../../shared/pegolotti-business-modules'
import type {
  PegolottiLiveSupplierId,
  PegolottiSupplierDirectoryEntry
} from '../../shared/pegolotti'
import { runtimeBotChats } from '../bots/bot-chat-session'
import type { CodexStructuredDynamicToolResolver } from '../codex/structured/tools/codex-structured-dynamic-tool'
import { delegatePegolottiNativeTask } from '../pegolotti/pegolotti-native-delegation'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  prepareConditionsAssistant,
  prepareDiscoveryAssistant,
  prepareInvoicesAssistant,
  prepareOrdersAssistant,
  preparePriceWatchAssistant,
  prepareProductsAssistant,
  preparePurchasingAssistant,
  prepareRecipesAssistant,
  prepareStocksAssistant,
  prepareSuppliersAssistant,
  prepareTreasuryAssistant
} from './pegolotti-assistant-provisioning'
import { pegolottiPrincipalToolOrigin } from './pegolotti-codex-principal-origin'
import { requirePegolottiCommercialAccess } from './pegolotti-commercial-extension-access'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'

const roles = {
  fournisseurs: { role: 'suppliers', prepare: prepareSuppliersAssistant },
  factures: { role: 'invoices', prepare: prepareInvoicesAssistant },
  commandes: { role: 'orders', prepare: prepareOrdersAssistant },
  produits: { role: 'products', prepare: prepareProductsAssistant },
  veille: { role: 'price-watch', prepare: preparePriceWatchAssistant },
  achats: { role: 'purchasing', prepare: preparePurchasingAssistant },
  conditions: { role: 'conditions', prepare: prepareConditionsAssistant },
  stocks: { role: 'stocks', prepare: prepareStocksAssistant },
  tresorerie: { role: 'treasury', prepare: prepareTreasuryAssistant },
  recettes: { role: 'recipes', prepare: prepareRecipesAssistant },
  recherche_fournisseurs: { role: 'discovery', prepare: prepareDiscoveryAssistant }
} as const
const inputSchema = z.strictObject({
  agent: z.enum(Object.keys(roles) as (keyof typeof roles)[]),
  titre: z.string().trim().min(1).max(100),
  demande: z.string().trim().min(1).max(4_000),
  fournisseurs: z.array(z.string().trim().min(1).max(200)).max(12).optional()
})

const supplierNames = new Intl.Collator('fr', { sensitivity: 'base' })

// Accepts a connector id or a supplier's exact display name when only one supplier carries it.
function resolveSuppliers(
  requested: readonly string[],
  suppliers: readonly PegolottiSupplierDirectoryEntry[]
): PegolottiLiveSupplierId[] | string {
  const resolved: PegolottiLiveSupplierId[] = []
  for (const value of requested) {
    const byId = suppliers.find(({ id }) => id === value)
    const byName = suppliers.filter(({ name }) => supplierNames.compare(name.trim(), value) === 0)
    const match = byId ?? (byName.length === 1 ? byName[0] : undefined)
    if (!match) {
      const known = suppliers.map(({ id, name }) => `${name} (${id})`).join(', ')
      return `Fournisseur « ${value} » ${byName.length > 1 ? 'ambigu' : 'introuvable'}. Fournisseurs autorisés : ${known || 'aucun'}.`
    }
    resolved.push(match.id)
  }
  return [...new Set(resolved)]
}

const descriptor = {
  name: 'confier_action_pegolotti',
  get description() {
    return translateMain(
      'pegolotti.startup.pegolotti.codex.business.delegation.0eefe58ae0',
      "Delegate a business request to the specialist assistant. Use this tool to continue an action from a screen in the main conversation. Choose recherche_fournisseurs to search the web for new sources or alternatives for an item in My Store. Choose the business area and cite identified suppliers when the request concerns them. Preserve the restaurant owner's exact request, quantities and limits. Any confirmation takes place in the specialist's conversation."
    )
  },
  inputSchema: z.toJSONSchema(inputSchema)
}

export function pegolottiCodexBusinessDelegation(
  runtime: OrcaRuntimeService
): CodexStructuredDynamicToolResolver {
  return (origin) => {
    const scope = pegolottiPrincipalToolOrigin(runtime, origin)
    if (!scope) {
      return undefined
    }
    return {
      descriptor,
      async invoke(call) {
        const refused = (message: string) => ({ success: false, text: message })
        const parsed = inputSchema.safeParse(call.arguments)
        if (!parsed.success) {
          return refused('Indique le métier et la demande à confier.')
        }
        const { agent, titre, demande } = parsed.data
        const { profileId } = scope
        const { caller, requestId, isCurrent } = scope.call(call)
        try {
          const admitted = await caller()
          if (!admitted || !isCurrent()) {
            return refused('La conversation a changé. Relance la demande dans le profil actif.')
          }
          const service = getPegolottiServiceForProfile(profileId)
          const principal = scope.principal()
          if (!principal) {
            return refused('Vérifie l’accès fournisseur de l’Assistant Pegolotti.')
          }
          const fournisseurs = resolveSuppliers(
            parsed.data.fournisseurs ?? [],
            service
              .supplierDirectory()
              .filter(({ id }) => hasPegolottiSupplierReadAccess(principal, id))
          )
          if (typeof fournisseurs === 'string') {
            return refused(fournisseurs)
          }
          const { role, prepare } = roles[agent]
          const module = getPegolottiAssistantModule(role)
          const extension = module && 'extensionId' in module ? module.extensionId : undefined
          const checkExtension = extension
            ? await requirePegolottiCommercialAccess(extension, profileId)
            : undefined
          const specialist = await prepare(profileId)
          const participants = () => {
            checkExtension?.()
            const current = scope.principal()
            const recipient = runtime.bots.list().find(({ id }) => id === specialist.id)
            if (
              !current ||
              !recipient ||
              recipient.hostId !== LOCAL_EXECUTION_HOST_ID ||
              recipient.paused ||
              recipient.agent !== 'codex' ||
              !isPegolottiAssistantPermissionMode(recipient.permissionMode)
            ) {
              throw new Error('L’assistant spécialisé est indisponible sur ce poste.')
            }
            if (
              fournisseurs.some((id) => !hasPegolottiSupplierReadAccess(recipient, id)) ||
              service
                .liveSupplierIds()
                .some(
                  (id) =>
                    hasPegolottiSupplierReadAccess(recipient, id) &&
                    !hasPegolottiSupplierReadAccess(current, id)
                )
            ) {
              throw new Error('Les droits des deux assistants ne couvrent pas cette demande.')
            }
            return { principal: current, recipient }
          }
          participants()
          await runtimeBotChats(runtime).ensure(specialist.id)
          const receipt = await delegatePegolottiNativeTask(
            { runtime, profileId, isCurrentProfile: isCurrent },
            { caller: admitted, requestId },
            {
              key: 'pegolotti-business-action-v1',
              subject: JSON.stringify({ agent, demande, fournisseurs }),
              marker: 'Pegolotti · action métier',
              objective: 'Suivre une action métier dans Pegolotti',
              title: titre,
              instructions: [
                demande,
                'Utilise les outils de ton métier. Pour une action à confirmer, prépare la proposition dans ton chat et indique où la vérifier. Rapporte le résultat et les limites avec worker_done. Affiche les noms et références métier dans tes réponses.'
              ],
              dispatchPrefix: 'pegolotti-action',
              noRecipient: 'Ouvre la conversation de cet assistant pour lui confier la demande.',
              notDispatched: 'La demande n’a pas pu être confiée à cet assistant.',
              participants
            }
          )
          return {
            success: Boolean(receipt.dispatchId),
            text: receipt.dispatchId
              ? `Demande confiée à ${specialist.name}. Son suivi est accessible dans Équipe, dans l’onglet Travaux.`
              : 'La demande attend son affectation dans Travaux.'
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : ''
          return refused(
            message === 'Les droits des deux assistants ne couvrent pas cette demande.'
              ? message
              : 'Vérifie que l’assistant et son module sont disponibles pour cette demande.'
          )
        }
      }
    }
  }
}
