import {
  supplierLoginDiscoveryCandidates,
  type SupplierLoginOidcMetadata
} from './supplier-login-oidc-metadata'
import {
  matchSupplierLoginEndpoint,
  parseSupplierLoginCodeRequest,
  parseSupplierLoginFragmentAuthorization
} from './supplier-login-oidc-request'

export function supplierDirectAuthorization(target: URL, portalOrigin: string) {
  const code = parseSupplierLoginCodeRequest(target, portalOrigin, true)
  if (code) {
    return code
  }
  const fragment = parseSupplierLoginFragmentAuthorization(target, portalOrigin)
  return fragment ? { kind: 'fragment' as const, ...fragment } : null
}

export async function resolveSupplierDirectAuthorization(
  target: URL,
  portalOrigin: string,
  load: (discovery: URL) => Promise<SupplierLoginOidcMetadata | null> | undefined
) {
  const parameters = supplierDirectAuthorization(target, portalOrigin)
  if (!parameters) {
    return null
  }
  const providers = await Promise.all(
    supplierLoginDiscoveryCandidates(target).map((url) => load(url) ?? Promise.resolve(null))
  )
  const metadata = providers.find(
    (provider) =>
      provider &&
      matchSupplierLoginEndpoint(target, provider.authorization) &&
      provider.responseTypes.has(parameters.kind === 'code' ? 'code' : parameters.responseType)
  )
  return metadata ? { ...parameters, metadata } : null
}
