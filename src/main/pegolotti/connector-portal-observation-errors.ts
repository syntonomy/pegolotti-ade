import type { SupplierPortalRedirectError } from './supplier-portal-http-request'

const redirectExplanations = {
  origin:
    'Le portail redirige vers une autre origine. Cette navigation reste hors de la session fournisseur.',
  route:
    'Le portail redirige vers une page du même site qui ne fait pas partie des liens de lecture autorisés.',
  parameters:
    'Le portail redirige vers une adresse avec des paramètres de navigation non autorisés.',
  method: 'La redirection du portail ne permet pas une lecture simple de la page.',
  limit: 'Le portail dépasse le nombre de redirections autorisé.'
}

export class ConnectorPortalObservationRedirectError extends Error {
  constructor(
    reason: SupplierPortalRedirectError['reason'],
    // The read bounced to sign-in, the same test the installed connector applies.
    readonly bounce = false
  ) {
    super(redirectExplanations[reason])
  }
}

export class ConnectorPortalAgentActionError extends Error {}
