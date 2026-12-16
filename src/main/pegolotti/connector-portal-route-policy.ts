import { sameSupplierOrigin } from './supplier-portal-origin'

export const connectorChallengePath =
  /(?:^|\/)(?:login|log-in|signin|sign-in|connexion|connexion-compte|authenticate|challenge|verifycode|twofactor|mfa|otp)(?:[./_-]|$)/i
const writePath =
  /(?:^|[/._-])(?:logoff|logout|signout|sign-out|deconnexion|delete|remove|supprim|retir|cancel|annul|add|creat|edit|update|modifi|payment|pay|paiement|checkout|commander|validate|valider|submit|confirm|download|export)/i

export function isConnectorSignInPath(path: string): boolean {
  return connectorChallengePath.test(path)
}

export function isConnectorWritePath(path: string): boolean {
  return writePath.test(path)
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
