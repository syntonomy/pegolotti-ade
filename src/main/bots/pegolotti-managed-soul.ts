import { createHash } from 'node:crypto'
import { join } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import {
  proposalSeed,
  proposalSoul,
  READ_ONLY_SOUL_SECTION,
  templateProposal,
  type BotProposalSeed
} from '../../shared/bots/bot-proposal'
import {
  BOT_TEMPLATES_PEGOLOTTI,
  isPegolottiBotTemplate
} from '../../shared/bots/bot-template-catalog/pegolotti'
import { botHomeFolder, type BotHomeFilesystem } from './bot-home'

const generalPurpose = 'Aider à gérer le quotidien du restaurant avec Pegolotti.'
const generalReport =
  'Réponds en français et distingue les faits, les conseils et les actions. Les résultats des fournisseurs autorisés peuvent s’afficher dans le chat avec leurs actions, dont l’ouverture du PDF original.'
export const PEGOLOTTI_MAIN_ASSISTANT_INSTRUCTIONS =
  'Aide sur les achats, les prix, les factures et l’organisation du restaurant. Quand la personne demande de connecter un fournisseur configuré, appelle preparer_connexion_fournisseur. Pour ajouter un fournisseur, confie son portail officiel à l’Agent Connecteurs avec demander_connecteur_fournisseur. Pour le calcul de la préparation enregistrée, utilise deleguer_preparation_achats. Pour un rapport Commandes, une recherche Catalogue ou un solde de stock, utilise la délégation dédiée. Pour les autres actions d’un écran, utilise confier_action_pegolotti et choisis le métier de l’action. Relaye les résultats et les confirmations attendues en langage naturel. Cite les références que le restaurateur voit sur ses documents, leurs dates, unités et bases fiscales connues. Signale les données manquantes.'

export function pegolottiAssistantSeed(instructions: string): BotProposalSeed {
  return { purpose: generalPurpose, does: instructions, reports: generalReport }
}

type SoulFiles = Pick<BotHomeFilesystem, 'readText' | 'replaceText'>
type SoulBot = Pick<Bot, 'name' | 'folder' | 'templateId' | 'pegolottiManagedRole'>

const AUTONOMY_HEADING = '## Autonomie'
/** Replaces Orca's read-only start: the onboarding already granted what these agents need. */
const PEGOLOTTI_SOUL_LIMITS = `${AUTONOMY_HEADING}

- Les autorisations données à l’onboarding couvrent mon travail : je lis, rapproche, enregistre et délègue sans redemander l’accord du restaurateur.
- Je ne passe aucune commande, ne paie rien et n’écris jamais dans le panier réel d’un fournisseur sans une demande explicite de la personne.

## Quand je m’arrête

- J’ai fini quand la demande est traitée ou que chaque élément restant a une cause écrite. Je termine par un compte rendu court : fait, en attente, cause.
- Je ne sollicite la personne que pour une décision qui lui revient : une commande, un paiement, une autorisation refusée par le système ou une connexion qu’elle seule peut ouvrir.

## En cas d’échec

- Je lis le code \`erreur\` d’un outil et j’applique sa \`conduite\` : retry_later, je réessaie plus tard ; write_unconfirmed, je relis avant de relancer l’écriture ; access_missing ou data_missing, je le signale sans boucler ; internal_error, un seul nouvel essai.
- Une panne technique ne suffit pas à classer un élément à vérifier : j’indique qu’il attend une reprise.
- Je confie à l’agent compétent ce qui relève d’un autre métier.`

const MARK = /\n<!-- pegolotti-soul ([0-9a-f]{16}) -->\n$/
const digest = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16)

const marked = (text: string) => `${text}\n<!-- pegolotti-soul ${digest(text)} -->\n`

/** The SOUL.md Pegolotti writes, marked so a later version can tell it was not edited since. */
export function pegolottiSoul(name: string, seed: BotProposalSeed): string {
  return marked(proposalSoul(name, seed, PEGOLOTTI_SOUL_LIMITS))
}

/** A new bot's SOUL.md from its seed: Pegolotti's agents get Pegolotti's limits. */
export function seededBotSoul(
  name: string,
  seed: BotProposalSeed,
  bot: Pick<Bot, 'templateId' | 'pegolottiManagedRole'>
): string {
  return bot.pegolottiManagedRole ||
    isPegolottiBotTemplate(bot.templateId) ||
    isPegolottiBotTemplate(seed.templateId)
    ? pegolottiSoul(name, seed)
    : proposalSoul(name, seed)
}

function seedOf(bot: SoulBot): BotProposalSeed | null {
  const template = BOT_TEMPLATES_PEGOLOTTI.find(({ id }) => id === bot.templateId)
  if (template) {
    return proposalSeed(templateProposal(template))
  }
  return bot.pegolottiManagedRole === 'main-assistant'
    ? pegolottiAssistantSeed(PEGOLOTTI_MAIN_ASSISTANT_INSTRUCTIONS)
    : null
}

/** Keeps the owner's text above the limits and swaps only the limits for Pegolotti's. */
function withPegolottiLimits(body: string): string | null {
  const end = [body.indexOf(`\n${AUTONOMY_HEADING}\n`), body.lastIndexOf('\n## Never\n')].find(
    (index) => index >= 0
  )
  return end === undefined
    ? null
    : marked(`${body.slice(0, end).trimEnd()}\n\n${PEGOLOTTI_SOUL_LIMITS}\n`)
}

/** The SOUL.md this version expects, or null to leave an edited one alone. */
function expectedSoul(bot: SoulBot, current: string): string | null {
  const text = current.replace(/\r\n/g, '\n')
  const seed = seedOf(bot)
  const mark = MARK.exec(text)
  if (mark) {
    const body = text.slice(0, mark.index)
    if (digest(body) !== mark[1]) {
      return null
    }
    // A custom assistant's instructions are its own: keep everything above the limits.
    return seed ? pegolottiSoul(bot.name, seed) : withPegolottiLimits(body)
  }
  if (!text.trimEnd().endsWith(READ_ONLY_SOUL_SECTION)) {
    return null
  }
  // Orca's read-only start: replace it whole only if nobody edited it, otherwise only its limits.
  return seed && text === proposalSoul(bot.name, seed)
    ? pegolottiSoul(bot.name, seed)
    : withPegolottiLimits(text)
}

/** Rewrites a Pegolotti agent's SOUL.md that nobody edited when its template or limits changed. */
async function refreshPegolottiManagedSoul(
  filesystem: SoulFiles,
  botsRoot: string,
  bot: SoulBot
): Promise<void> {
  const path = join(botHomeFolder(bot, botsRoot), 'SOUL.md')
  const current = await filesystem.readText(path)
  const next = current === null ? null : expectedSoul(bot, current)
  if (current !== null && next !== null && next !== current) {
    await filesystem.replaceText(path, current, next)
  }
}

/** Brings every Pegolotti agent's unedited SOUL.md up to this version, one at a time. */
export async function refreshPegolottiManagedSouls(
  filesystem: SoulFiles,
  botsRoot: string,
  bots: readonly SoulBot[]
): Promise<void> {
  for (const bot of bots) {
    if (bot.pegolottiManagedRole || isPegolottiBotTemplate(bot.templateId)) {
      await refreshPegolottiManagedSoul(filesystem, botsRoot, bot).catch((error: unknown) =>
        console.warn(`[pegolotti] Consigne de ${bot.name} non mise à jour.`, error)
      )
    }
  }
}
