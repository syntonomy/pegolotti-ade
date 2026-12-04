import { isPegolottiAssistantPermissionMode } from '../../shared/bots/pegolotti-assistant-permissions'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiChatDraft } from '../../shared/pegolotti-chat-draft'
import { prepareConditionsAssistant } from './pegolotti-assistant-provisioning'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'

export async function prepareCommercialConditionsAssistant(
  profileId: string,
  supplierId: PegolottiLiveSupplierId,
  revision: number,
  amendment = false
) {
  const service = getPegolottiServiceForProfile(profileId)
  const assertCurrent = async () => {
    if (
      getPegolottiServiceForProfile(profileId) !== service ||
      !service.liveSupplierIds().includes(supplierId) ||
      (await service.declaredCommercialConditions.read(supplierId)).revision !== revision
    ) {
      throw new Error('Le fournisseur, la déclaration ou le profil a changé.')
    }
  }
  await assertCurrent()
  const bot = await prepareConditionsAssistant(profileId)
  await assertCurrent()
  if (
    bot.paused ||
    bot.agent !== 'codex' ||
    !isPegolottiAssistantPermissionMode(bot.permissionMode)
  ) {
    throw new Error('L’Agent Conditions doit être disponible avec sa configuration Codex.')
  }
  const draft: PegolottiChatDraft = {
    text: `Prépare ${amendment ? 'l’avenant partiel' : 'les conditions commerciales'} de ${service.supplierName(supplierId)} à partir de ma déclaration.`,
    context: `Fournisseur ${supplierId}, déclaration enregistrée révision ${revision}. Appelle lire_conditions_declarees_fournisseur et vérifie la révision. Si elle a changé ou si le texte est vide, arrête-toi et demande le bon texte. Utilise les conditions saisies ou le contrat transmis dans Fournisseurs. ${amendment ? 'Vérifie sa date d’effet. Demande-la si elle manque ou si elle est ambiguë. Appelle ensuite lire_base_avenant_fournisseur et utilise la composition par règles ciblées.' : ''} Explique les points incertains et, si les clauses sont représentables, prépare une proposition avec proposer_conditions_declarees_fournisseur.`
  }
  return { bot, draft }
}
