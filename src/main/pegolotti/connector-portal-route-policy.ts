import { sameSupplierOrigin } from './supplier-portal-origin'

export const connectorChallengePath =
  /(?:^|\/)(?:login|log-in|signin|sign-in|connexion|connexion-compte|authenticate|challenge|verifycode|twofactor|mfa|otp)(?:[./_-]|$)/i
const writePath =
  /(?:^|[/._-])(?:logoff|logout|signout|sign-out|deconnexion|delete|remove|supprim|retir|cancel|annul|add|creat|edit|update|modifi|payment|pay|paiement|checkout|commander|validate|valider|submit|confirm|download|export)/i

const sideEffectToken =
  /(?:^|[/._-])(?:logoff|logout|signout|signoff|sign[-_]out|log[-_]out|log[-_]off|endsession|deconnexion|delete|remove|supprimer|retirer|cancel|annuler|add|ajouter|create|update|clear|empty|vider|reorder|recommander|payment|pay|paiement|checkout|commander|validate|valider|submit|confirm|confirmer)(?=[/._-]|$)/i
// Lower-case compounds such as `/cart/additem/42` or `/panier/ajouterproduit/12`.
const sideEffectCompound =
  /(?:^|[/._-])(?:add|remove|delete|update|clear|empty|ajouter|supprimer|vider|modifier)(?:to|au)?(?:cart|basket|items?|products?|lines?|articles?|panier|produits?|lignes?)(?=[/._-]|$)/i

/** A whole path word that writes, signs out or validates; `/address` or `/payload` are plain reads. */
export function isConnectorSideEffectPath(path: string): boolean {
  const words = path.replace(/([a-z])([A-Z])/g, '$1-$2')
  return sideEffectToken.test(words) || sideEffectCompound.test(words)
}

export function isConnectorSignInPath(path: string): boolean {
  return connectorChallengePath.test(path)
}

export function isConnectorReadPath(path: string): boolean {
  return !connectorChallengePath.test(path) && !writePath.test(path)
}

export function isConnectorDocumentReadPath(path: string): boolean {
  return (
    isConnectorReadPath(path) &&
    !/(?:^|\/)(?:cart|basket|panier|preparation|passercommande|selectclient)(?:[/._-]|$)/i.test(
      path
    ) &&
    !/(?:^|\/)\d+(?:\/|$)/.test(path)
  )
}

export function connectorObservedPath(value: string, base: string): string | null {
  const current = new URL(base)
  const url = URL.parse(value, current.href)
  if (!url || !sameSupplierOrigin(url.href, current.origin) || url.search || url.hash) {
    return null
  }
  const path = url.pathname
  return path.length <= 240 &&
    /^\/[a-z0-9/._~-]*$/i.test(path) &&
    !path.split('/').some((segment) => /^[a-f\d]{20,}$|^[\w-]{40,}$/i.test(segment))
    ? path
    : null
}
