import type { Bot } from '../../shared/bot-types'
import { LOOK_AROUND_DEFAULTS } from '../../shared/bots/bot-look-around'
import {
  findPegolottiDocumentAssistant,
  isPegolottiPriceWatchAssistant,
  PEGOLOTTI_DOCUMENT_ROLES,
  type PegolottiDocumentRole
} from '../../shared/bots/pegolotti-supplier-access'
import {
  BOT_TEMPLATES_PEGOLOTTI,
  PEGOLOTTI_PRICE_WATCH_TEMPLATE,
  PEGOLOTTI_PRODUCTS_TEMPLATE
} from '../../shared/bots/bot-template-catalog/pegolotti'
import { proposalCreateParams, templateProposal } from '../../shared/bots/bot-proposal'
import { freeBotName } from '../../shared/bots/bot-template-view'
import type { BotOrigin } from '../bots/bot-controller'
import { botTemplateCreation } from '../bots/bot-template-create'
import {
  ensurePegolottiRestaurantMenuSkills,
  refreshPegolottiManagedSkill
} from '../bots/pegolotti-managed-skill-updates'
import { botShareCreateDeps } from '../runtime/rpc/methods/bots-share-create-deps'
import { mainProcessState as state } from './main-process-state'
import { requirePegolottiCommercialAccess } from './pegolotti-commercial-extension-access'
import { businessAssistants } from './pegolotti-business-assistants'

const preparingAssistants = new Map<string, Promise<Bot>>()
const assistantDefaults = {
  firstRun: undefined,
  lookAround: { ...LOOK_AROUND_DEFAULTS, on: false },
  tidyUp: { on: false }
} satisfies BotOrigin

const generalAssistantPurpose = 'Aider à gérer le quotidien du restaurant avec Pegolotti.'
const generalAssistantReport =
  'Réponds en français et distingue les faits, les conseils et les actions. Les résultats des fournisseurs autorisés peuvent s’afficher dans le chat avec leurs actions, dont l’ouverture du PDF original.'
const mainAssistantInstructions =
  'Aide sur les achats, les prix, les factures et l’organisation du restaurant. Quand la personne demande de connecter un fournisseur configuré, appelle preparer_connexion_fournisseur. Pour ajouter un fournisseur, confie son portail officiel à l’Agent Connecteurs avec demander_connecteur_fournisseur. Pour le calcul de la préparation enregistrée, utilise deleguer_preparation_achats. Pour un rapport Commandes, une recherche Catalogue ou un solde de stock, utilise la délégation dédiée. Pour les autres actions d’un écran, utilise confier_action_pegolotti et choisis le métier de l’action. Relaye les résultats et les confirmations attendues en langage naturel. Cite les références que le restaurateur voit sur ses documents, leurs dates, unités et bases fiscales connues. Signale les données manquantes.'

function requireActiveProfileId(): string {
  const profileId = state.activeOrcaProfile?.profile.id
  if (!profileId) {
    throw new Error('Le profil Pegolotti est en cours de démarrage.')
  }
  return profileId
}

function requireAssistantRuntime() {
  const { runtime } = state
  if (!runtime?.bots.enabled()) {
    throw new Error('Le service des assistants Pegolotti est indisponible.')
  }
  return runtime
}

export async function createPegolottiAssistant({
  name,
  instructions,
  role
}: {
  name: string
  instructions: string
  role: 'main-assistant' | 'custom-assistant'
}): Promise<Bot> {
  const profileId = requireActiveProfileId()
  const bot = await requireAssistantRuntime().bots.create(
    {
      name,
      agent: 'codex',
      permissionMode: 'ask',
      seed: {
        purpose: generalAssistantPurpose,
        does: instructions,
        reports: generalAssistantReport
      }
    },
    {
      ...assistantDefaults,
      pegolottiManagedRole: role
    }
  )
  if (profileId !== requireActiveProfileId()) {
    throw new Error('Le profil Pegolotti a changé.')
  }
  return bot
}

function prepareAssistantOnce(
  profileId: string,
  role:
    | 'main-assistant'
    | 'price-watch'
    | 'products'
    | keyof typeof businessAssistants
    | PegolottiDocumentRole,
  prepare: () => Promise<Bot>
): Promise<Bot> {
  const key = `${profileId}:${role}`
  const pending = preparingAssistants.get(key)
  if (pending) {
    return pending
  }
  const preparing = prepare().finally(() => preparingAssistants.delete(key))
  preparingAssistants.set(key, preparing)
  return preparing
}

async function createPegolottiTemplateAssistant(
  profileId: string,
  runtime: NonNullable<typeof state.runtime>,
  templateId:
    | typeof PEGOLOTTI_PRODUCTS_TEMPLATE
    | typeof PEGOLOTTI_PRICE_WATCH_TEMPLATE
    | (typeof businessAssistants)[keyof typeof businessAssistants]['template']
    | (typeof PEGOLOTTI_DOCUMENT_ROLES)[PegolottiDocumentRole],
  origin?: BotOrigin
): Promise<Bot> {
  const template = BOT_TEMPLATES_PEGOLOTTI.find(({ id }) => id === templateId)!
  const controller = runtime.bots
  const name = freeBotName(
    template.name,
    controller.list().map((bot) => bot.name)
  )
  const parameters = proposalCreateParams(templateProposal(template, { name }), 'codex', {
    templatePackages: true
  })
  const creation = botTemplateCreation(botShareCreateDeps(runtime), {
    ...parameters,
    fromTemplate: { id: template.id, skills: [...template.skills] },
    permissionMode: 'ask',
    skipKickoff: true
  })
  const bot = await creation.finish(
    await controller.create(creation.params, {
      ...creation.origin,
      ...assistantDefaults,
      ...origin
    })
  )
  if (requireActiveProfileId() !== profileId || state.runtime !== runtime) {
    throw new Error('Le profil Pegolotti a changé.')
  }
  return bot
}

export async function prepareProductsAssistant(profileId: string): Promise<Bot> {
  if (requireActiveProfileId() !== profileId) {
    throw new Error('Le profil Pegolotti a changé.')
  }
  const runtime = requireAssistantRuntime()
  return prepareAssistantOnce(profileId, 'products', async () => {
    const bot =
      runtime.bots.list().find((bot) => bot.templateId === PEGOLOTTI_PRODUCTS_TEMPLATE) ??
      (await createPegolottiTemplateAssistant(profileId, runtime, PEGOLOTTI_PRODUCTS_TEMPLATE))
    if (bot.paused || bot.agent !== 'codex' || bot.permissionMode !== 'ask') {
      throw new Error('Vérifie l’état et les autorisations de l’Agent Produits dans Équipe.')
    }
    return bot
  })
}

async function prepareDocumentAssistant(
  profileId: string,
  role: PegolottiDocumentRole
): Promise<Bot> {
  if (requireActiveProfileId() !== profileId) {
    throw new Error('Le profil Pegolotti a changé.')
  }
  const runtime = requireAssistantRuntime()
  return prepareAssistantOnce(profileId, role, async () => {
    return (
      findPegolottiDocumentAssistant(runtime.bots.list(), role) ??
      (await createPegolottiTemplateAssistant(profileId, runtime, PEGOLOTTI_DOCUMENT_ROLES[role], {
        pegolottiManagedRole: role
      }))
    )
  })
}

export const prepareInvoicesAssistant = (profileId: string): Promise<Bot> =>
  prepareDocumentAssistant(profileId, 'invoices')
export const prepareOrdersAssistant = (profileId: string): Promise<Bot> =>
  prepareDocumentAssistant(profileId, 'orders')

async function prepareBusinessAssistant(
  profileId: string,
  role: keyof typeof businessAssistants
): Promise<Bot> {
  if (requireActiveProfileId() !== profileId) {
    throw new Error('Le profil Pegolotti a changé.')
  }
  const runtime = requireAssistantRuntime()
  const { template, find } = businessAssistants[role]
  return prepareAssistantOnce(profileId, role, async () => {
    const existing = find(runtime.bots.list())
    if (!existing) {
      return createPegolottiTemplateAssistant(profileId, runtime, template, {
        pegolottiManagedRole: role
      })
    }
    if (role === 'recipes') {
      await ensurePegolottiRestaurantMenuSkills(botShareCreateDeps(runtime), existing)
    }
    return existing
  })
}

export const prepareSuppliersAssistant = (profileId: string): Promise<Bot> =>
  prepareBusinessAssistant(profileId, 'suppliers')
export const preparePurchasingAssistant = (profileId: string): Promise<Bot> =>
  prepareCommercialAssistant(profileId, 'purchasing')
export const prepareConditionsAssistant = (profileId: string): Promise<Bot> =>
  prepareBusinessAssistant(profileId, 'conditions')
async function prepareCommercialAssistant(
  profileId: string,
  role: 'stocks' | 'treasury' | 'recipes' | 'purchasing' | 'discovery'
) {
  const assertAccess = await requirePegolottiCommercialAccess(
    role === 'purchasing' ? 'preparation' : role === 'discovery' ? 'supplier-discovery' : role,
    profileId
  )
  const assistant = await prepareBusinessAssistant(profileId, role)
  assertAccess()
  return assistant
}
export const prepareStocksAssistant = (profileId: string): Promise<Bot> =>
  prepareCommercialAssistant(profileId, 'stocks')
export const prepareTreasuryAssistant = (profileId: string): Promise<Bot> =>
  prepareCommercialAssistant(profileId, 'treasury')
export const prepareRecipesAssistant = (profileId: string): Promise<Bot> =>
  prepareCommercialAssistant(profileId, 'recipes')
export async function prepareDiscoveryAssistant(profileId: string): Promise<Bot> {
  const runtime = requireAssistantRuntime()
  const assistant = await prepareCommercialAssistant(profileId, 'discovery')
  if (state.runtime === runtime && requireActiveProfileId() === profileId) {
    await refreshPegolottiManagedSkill(
      botShareCreateDeps(runtime),
      assistant,
      'pegolotti-rechercher-fournisseurs'
    )
  }
  return assistant
}

export async function prepareMainAssistant(): Promise<Bot> {
  const profileId = requireActiveProfileId()
  const controller = requireAssistantRuntime().bots
  return prepareAssistantOnce(profileId, 'main-assistant', async () => {
    const existing = controller
      .list()
      .find((entry) => entry.pegolottiManagedRole === 'main-assistant')
    return (
      existing ??
      (await createPegolottiAssistant({
        name: 'Assistant Pegolotti',
        instructions: mainAssistantInstructions,
        role: 'main-assistant'
      }))
    )
  })
}

export function startPegolottiMainAssistant(): void {
  if (state.runtime?.bots.enabled()) {
    void prepareMainAssistant().catch((error) => {
      console.warn('[pegolotti] Assistant principal indisponible au démarrage.', error)
    })
  }
}

export function startPegolottiAssistants(): void {
  startPegolottiMainAssistant()
  const { activeOrcaProfile, runtime } = state
  if (!activeOrcaProfile || !runtime?.bots.enabled()) {
    return
  }
  const assistants = [
    ['Factures', prepareInvoicesAssistant, 'pegolotti-consulter-factures'],
    ['Commandes', prepareOrdersAssistant],
    ['Fournisseurs', prepareSuppliersAssistant],
    ['Achats', preparePurchasingAssistant, 'pegolotti-preparer-achats'],
    ['Veille', preparePriceWatchAssistant, 'pegolotti-suivre-prix'],
    ['Produits', prepareProductsAssistant],
    ['Conditions', prepareConditionsAssistant]
  ] as const
  for (const [name, prepare, skill] of assistants) {
    void prepare(activeOrcaProfile.profile.id)
      .then((bot) => {
        if (skill && state.runtime === runtime) {
          return refreshPegolottiManagedSkill(botShareCreateDeps(runtime), bot, skill)
        }
        return undefined
      })
      .catch((error) => console.warn(`[pegolotti] Agent ${name} indisponible au démarrage.`, error))
  }
}

export async function preparePriceWatchAssistant(profileId: string): Promise<Bot> {
  if (requireActiveProfileId() !== profileId) {
    throw new Error('Le profil Pegolotti a changé.')
  }
  const runtime = requireAssistantRuntime()
  return prepareAssistantOnce(
    profileId,
    'price-watch',
    async () =>
      runtime.bots
        .list()
        .find(
          (bot) => bot.pegolottiManagedRole === 'price-watch' && isPegolottiPriceWatchAssistant(bot)
        ) ??
      (await createPegolottiTemplateAssistant(profileId, runtime, PEGOLOTTI_PRICE_WATCH_TEMPLATE, {
        pegolottiManagedRole: 'price-watch'
      }))
  )
}
