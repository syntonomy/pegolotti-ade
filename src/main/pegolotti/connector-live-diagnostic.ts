import { SupplierPortalContractError, supplierFailureLog } from './supplier-failure-log'
import { connectorProgramFailureDiagnostic } from './connector-program-failure-diagnostic'

const nativeMessages = new Set([
  'La recette réelle du fournisseur a dépassé son budget.',
  'La lecture du compte et du catalogue est indisponible.',
  'Le compte fournisseur n’a pas été vérifié.',
  'La première page du catalogue est incomplète.',
  'Aucun article identifiable avec un prix exploitable n’a été vérifié.',
  'Le catalogue dépasse la recette réelle bornée ou répète son point de reprise.',
  'Le catalogue réel ne confirme pas sa couverture complète.',
  'Le catalogue réel ne confirme pas le prix et la base fiscale de chaque référence.',
  'La lecture des documents annoncés est indisponible.',
  'La lecture des commandes annoncées n’a pas renvoyé de liste.',
  'Le PDF échantillonné du fournisseur est invalide ou trop volumineux.',
  'La lecture de l’offre annoncée est indisponible.',
  'Aucune référence réelle ne permet de vérifier l’offre.',
  'L’offre ne correspond pas à la référence réelle vérifiée.',
  'La lecture des promotions annoncées est indisponible.',
  'La couverture réelle des promotions reste partielle. Inspecte les références inconnues et corrige leurs preuves avant de déclarer un relevé complet.',
  'La catégorie ne figure pas dans l’index PrestaShop authentifié.',
  'Le point de reprise du catalogue est invalide.',
  'Le panier PrestaShop n’a pas été reconnu.',
  'Une ligne du panier PrestaShop n’a pas été reconnue.',
  'Le panier PrestaShop contient des lignes ambiguës.',
  'La pagination rendue du catalogue n’est pas vérifiée.',
  'La lecture native du catalogue PrestaShop est indisponible.',
  'L’identifiant de la référence PrestaShop est incomplet.',
  'Le document PrestaShop ne correspond pas à la page attendue.',
  'La réponse du portail ne respecte pas le contrat Pegolotti.',
  'La route du récapitulatif ne permet pas une lecture sans engagement.',
  'Le récapitulatif ne confirme pas la page de lecture attendue.',
  'Le récapitulatif ne confirme pas une page authentifiée exploitable.',
  'Les programmes fournisseur ne sont pas disponibles dans cette édition.'
])

export function connectorLiveDiagnosticMessage(error: unknown): string {
  if (error instanceof SupplierPortalContractError) {
    if (nativeMessages.has(error.message)) {
      return error.message
    }
    const code = connectorProgramFailureDiagnostic(error)
    if (code) {
      return `Le programme fournisseur n’a pas satisfait son contrat (${code}). Corrige le rôle et la route indiqués.`
    }
  }
  const diagnostic = supplierFailureLog(error)
  if (diagnostic.code === 'login-required') {
    return 'Le compte fournisseur doit être reconnecté et vérifié avant de reprendre cette lecture.'
  }
  if (
    diagnostic.httpStatus &&
    Number.isInteger(diagnostic.httpStatus) &&
    diagnostic.httpStatus >= 100 &&
    diagnostic.httpStatus <= 599
  ) {
    return `Le portail fournisseur a répondu HTTP ${diagnostic.httpStatus}. Vérifie l’accès de cette capacité.`
  }
  return 'La lecture réelle de cette capacité n’a pas confirmé le contrat. Reprends ses observations et ses scripts.'
}
