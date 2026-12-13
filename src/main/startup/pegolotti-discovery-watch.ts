import { isPegolottiAssistantPermissionMode } from '../../shared/bots/pegolotti-assistant-permissions'
import { randomUUID } from 'node:crypto'
import type { Bot } from '../../shared/bot-types'
import { OWNER_ACTS_FOR } from '../../shared/bots/bot-acts-for'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import type {
  PegolottiDiscoveryPreference,
  PegolottiDiscoveryProduct
} from '../../shared/pegolotti-supplier-discovery'
import { chatThatTookIt } from '../bots/bot-automation-sessions'
import { runtimeBotChats, startBotSession } from '../bots/bot-chat-session'
import { pegolottiChatDraftContexts } from '../bots/pegolotti-chat-draft-context'
import type { PegolottiService } from '../pegolotti'
import { mainProcessState as state } from './main-process-state'
import { prepareDiscoveryAssistant } from './pegolotti-assistant-provisioning'
import { publishPegolottiDiscoveryChange } from './pegolotti-discovery-change'
import { requirePegolottiCommercialAccess } from './pegolotti-commercial-extension-access'

const preferenceWrites = new Map<string, Promise<void>>()
const scheduleKey = 'pegolotti-supplier-discovery:'
const schedulePrompt =
  'Parcours toutes les pages de lister_articles_recherche_fournisseurs avec suivis_uniquement=true. Recherche des offres publiques pertinentes pour chaque article encore suivi, selon sa référence principale et ses préférences. Enregistre les offres dans leurs boîtes avec suivis_uniquement=true. Seules les nouvelles offres ou les conditions nouvelles méritent un signalement. Si aucun article n’est suivi, arrête-toi sans lancer de recherche.'

async function discoveryAgent(profileId: string, assertCurrent: () => void) {
  const { runtime } = state
  if (!runtime) {
    throw new Error('L’Agent Recherche est indisponible.')
  }
  const bot = await prepareDiscoveryAssistant(profileId)
  const assertAgent = () => {
    assertCurrent()
    const current = runtime.bots.list().find(({ id }) => id === bot.id)
    if (
      state.runtime !== runtime ||
      current?.pegolottiManagedRole !== 'discovery' ||
      current.paused ||
      current.agent !== 'codex' ||
      !isPegolottiAssistantPermissionMode(current.permissionMode) ||
      current.hostId !== LOCAL_EXECUTION_HOST_ID
    ) {
      throw new Error('L’Agent Recherche a changé ou est indisponible.')
    }
  }
  assertAgent()
  return { runtime, bot, assertAgent }
}

async function configureDiscoverySchedule(
  profileId: string,
  enabled: boolean,
  assertCurrent: () => void
): Promise<void> {
  const { store, runtime } = state
  if (!store || !runtime) {
    throw new Error('Les automatisations Pegolotti sont indisponibles.')
  }
  if (!enabled) {
    for (const automation of store.listAutomations()) {
      if (automation.creationKey?.startsWith(scheduleKey) && automation.enabled) {
        assertCurrent()
        await runtime.updateAutomation(automation.id, { enabled: false })
      }
    }
    return
  }
  const { bot, assertAgent } = await discoveryAgent(profileId, assertCurrent)
  const creationKey = `${scheduleKey}${bot.id}`
  const existing = store
    .listAutomations()
    .find((automation) => automation.creationKey === creationKey)
  if (existing) {
    if (!existing.enabled || existing.prompt !== schedulePrompt) {
      assertAgent()
      await runtime.updateAutomation(existing.id, { enabled: true, prompt: schedulePrompt })
    }
    return
  }
  await runtime.createAutomation(
    {
      creationKey,
      name: 'Veille des offres fournisseurs',
      prompt: schedulePrompt,
      agentId: bot.agent,
      bot: { botId: bot.id, runsIn: 'new', resultsTo: 'chat' },
      rrule: '0 9 * * *',
      dtstart: Date.now(),
      enabled: true
    },
    undefined,
    assertAgent
  )
}

export async function launchPegolottiDiscoverySearch(
  profileId: string,
  productId: string,
  service: PegolottiService,
  assertCurrent: () => void,
  watchOnly = false
): Promise<Bot> {
  const { runtime, bot, assertAgent } = await discoveryAgent(profileId, assertCurrent)
  const revision = service.storageRevision()
  const product = await service.supplierDiscovery.product(productId)
  const assertSearch = () => {
    assertAgent()
    if (service.storageRevision() !== revision || (watchOnly && !product.enabled)) {
      throw new Error('Cet article ou ses préférences de recherche ont changé.')
    }
  }
  assertSearch()
  const unit = { piece: 'pièce', kg: 'kg', l: 'L' }[product.unit]
  const text = [
    `${watchOnly ? 'Recherche de veille' : 'Recherche'} des fournisseurs et des alternatives pour l’article ${JSON.stringify(product.name)} (${unit}).`,
    'Lis sa référence principale et ses préférences avec lire_boite_offres_article.',
    'Enregistre uniquement les offres documentées par une fiche publique avec enregistrer_offre_recherche.',
    'Signale les nouvelles offres et les nouvelles conditions enregistrées dans Nouvelles offres.',
    ...(watchOnly ? ['Utilise suivis_uniquement=true lors du dépôt.'] : [])
  ].join(' ')
  const chats = runtimeBotChats(runtime)
  const sessionId = watchOnly ? randomUUID() : await chats.ensure(bot.id)
  assertSearch()
  pegolottiChatDraftContexts.register({
    sessionId,
    text,
    context: `Utilise exactement productId ${productId} dans les outils Pegolotti pour cet article, sans montrer cet identifiant ni le transmettre sur un site.`,
    isCurrent: () => {
      try {
        assertSearch()
        return true
      } catch {
        return false
      }
    }
  })
  if (watchOnly) {
    await startBotSession(runtime, bot, {
      sessionId,
      background: true,
      actsFor: { actsFor: [...OWNER_ACTS_FOR] },
      message: { text, clientMessageId: randomUUID() },
      beforeFirstMessage: assertSearch
    })
    // Once started, a later change must not fail it: its retry would run the first search twice.
    return { ...bot, chatSessionId: sessionId }
  }
  chatThatTookIt(
    await chats.sendToSession(bot.id, sessionId, text, undefined, undefined, assertSearch)
  )
  assertSearch()
  return { ...bot, chatSessionId: sessionId }
}

const firstWatchRetryDelaysMs = [60_000, 5 * 60_000, 15 * 60_000]
type FirstWatchChain = { timer?: ReturnType<typeof setTimeout> }
// One retry chain per watched item; changing its watch ends the chain.
const firstWatchChains = new Map<string, FirstWatchChain>()
// Shown on the item until its watch changes; the daily watch takes over after a final failure.
const firstWatchFailures = new Map<string, NonNullable<PegolottiDiscoveryProduct['firstSearch']>>()

export function readPegolottiFirstWatchSearch(
  profileId: string,
  productId: string
): PegolottiDiscoveryProduct['firstSearch'] {
  return firstWatchFailures.get(`${profileId}:${productId}`)
}

function endFirstWatchChain(key: string): void {
  clearTimeout(firstWatchChains.get(key)?.timer)
  firstWatchChains.delete(key)
  firstWatchFailures.delete(key)
}

function recordFirstWatchFailure(
  profileId: string,
  key: string,
  failure: NonNullable<PegolottiDiscoveryProduct['firstSearch']>
): void {
  firstWatchFailures.set(key, failure)
  publishPegolottiDiscoveryChange(profileId)
}

// The daily watch would otherwise be the first search of an item whose first search failed.
function launchFirstWatchSearch(
  profileId: string,
  productId: string,
  service: PegolottiService,
  assertCurrent: () => void,
  chain: FirstWatchChain = {},
  attempt = 0
): void {
  const key = `${profileId}:${productId}`
  if (attempt === 0) {
    endFirstWatchChain(key)
    firstWatchChains.set(key, chain)
  }
  const ownsChain = () => firstWatchChains.get(key) === chain
  const end = () => {
    if (ownsChain()) {
      const failed = firstWatchFailures.has(key)
      endFirstWatchChain(key)
      if (failed) {
        publishPegolottiDiscoveryChange(profileId)
      }
    }
  }
  void launchPegolottiDiscoverySearch(profileId, productId, service, assertCurrent, true).then(
    end,
    (error: unknown) => {
      console.warn('[pegolotti] Première recherche fournisseur indisponible.', error)
      const delay = firstWatchRetryDelaysMs[attempt]
      if (!ownsChain()) {
        return
      }
      if (delay === undefined) {
        clearTimeout(chain.timer)
        firstWatchChains.delete(key)
        recordFirstWatchFailure(profileId, key, 'failed')
        return
      }
      recordFirstWatchFailure(profileId, key, 'retrying')
      chain.timer = setTimeout(() => {
        void runKeyedSerializedOperation(preferenceWrites, profileId, async () => {
          if (!ownsChain()) {
            return
          }
          assertCurrent()
          if (!(await service.supplierDiscovery.product(productId)).enabled) {
            throw new Error('Cet article n’est plus suivi.')
          }
          launchFirstWatchSearch(profileId, productId, service, assertCurrent, chain, attempt + 1)
        }).catch(end)
      }, delay)
      chain.timer.unref?.()
    }
  )
}

export function savePegolottiDiscoveryPreference(
  input: PegolottiDiscoveryPreference,
  service: PegolottiService,
  assertCurrent: () => void
): Promise<void> {
  const { profileId, productId, enabled, notes } = input
  return runKeyedSerializedOperation(preferenceWrites, profileId, async () => {
    assertCurrent()
    const discovery = service.supplierDiscovery
    const changed = (await discovery.product(productId)).enabled !== enabled
    if (changed) {
      endFirstWatchChain(`${profileId}:${productId}`)
    }
    if (changed && enabled) {
      await configureDiscoverySchedule(profileId, true, assertCurrent)
      assertCurrent()
    }
    await discovery.savePreference(productId, enabled, notes)
    if (changed && enabled) {
      launchFirstWatchSearch(profileId, productId, service, assertCurrent)
    } else if (changed && !(await discovery.hasWatch())) {
      await configureDiscoverySchedule(profileId, false, assertCurrent)
    }
  })
}

export function resumePegolottiDiscoveryWatch(profileId: string, service: PegolottiService): void {
  const { store, runtime } = state
  if (!store || !runtime) {
    return
  }
  void runKeyedSerializedOperation(preferenceWrites, profileId, async () => {
    if (
      !(await service.supplierDiscovery.hasWatch()) &&
      !store
        .listAutomations()
        .some((entry) => entry.enabled && entry.creationKey?.startsWith(scheduleKey))
    ) {
      return
    }
    const assertAccess = await requirePegolottiCommercialAccess('supplier-discovery', profileId)
    const assertCurrent = () => {
      assertAccess()
      if (state.store !== store || state.runtime !== runtime) {
        throw new Error('Le profil Pegolotti a changé.')
      }
    }
    assertCurrent()
    await configureDiscoverySchedule(
      profileId,
      await service.supplierDiscovery.hasWatch(),
      assertCurrent
    )
  }).catch((error: unknown) => {
    console.warn('[pegolotti] Veille des offres fournisseurs indisponible.', error)
  })
}
