import type { SupplierPortalRedirectError } from './supplier-portal-http-request'

type RedirectTarget = { host: string; path: string }

const redirectExplanations: Record<
  SupplierPortalRedirectError['reason'],
  (target: string) => string
> = {
  origin: (target) =>
    `Le portail redirige vers ${target}, hors du site du fournisseur et de ses hôtes référencés.`,
  route: (target) =>
    `Le portail redirige vers ${target}, une adresse de connexion, d’écriture ou de validation que la lecture simple ne suit pas : lis-la avec pageRendue.`,
  parameters: (target) =>
    `Le portail redirige vers ${target}, une adresse de connexion, d’écriture ou de validation que la lecture simple ne suit pas : lis-la avec pageRendue.`,
  method: () => 'La redirection du portail ne permet pas une lecture simple de la page.',
  limit: () => 'Le portail dépasse le nombre de redirections autorisé.'
}

export class ConnectorPortalObservationRedirectError extends Error {
  constructor(
    reason: SupplierPortalRedirectError['reason'],
    // The read bounced to sign-in, the same test the installed connector applies.
    readonly bounce = false,
    readonly target?: RedirectTarget
  ) {
    super(
      redirectExplanations[reason](target ? `${target.host}${target.path}` : 'une autre adresse')
    )
  }
}

export class ConnectorPortalAgentActionError extends Error {}

/** ADE refused a read for the agent: `code` and `at` say which address and why. */
export class ConnectorPortalReadRefusal extends ConnectorPortalAgentActionError {
  constructor(
    readonly code: string,
    message: string,
    readonly at?: { method?: string; host?: string; path?: string; status?: number }
  ) {
    super(message)
  }
}

/** A read that answered with data instead of an HTML page. */
export class ConnectorPortalDataReply extends Error {
  constructor(
    readonly reply: { url: string; status: number; contentType: string; bytes: ArrayBuffer }
  ) {
    super(`La page du portail ne fournit pas un document HTML lisible (HTTP ${reply.status}).`)
  }
}
