import Constants from 'expo-constants'
import * as z from 'zod'

const SUPPORT_ORIGIN = 'https://pegolotti-assistance.pegolotti.chatgpt.site'
const DiagnosticsEndpointSchema = z.string().url().optional().catch(undefined)

export const pegolottiSupportLinks = {
  website: `${SUPPORT_ORIGIN}/`,
  support: `${SUPPORT_ORIGIN}/mobile/support/`,
  privacy: `${SUPPORT_ORIGIN}/mobile/confidentialite/`,
  source: 'https://github.com/syntonomy/pegolotti-ade'
}

export function configuredDiagnosticsEndpoint(): string | null {
  const configured = DiagnosticsEndpointSchema.parse(
    Constants.expoConfig?.extra?.pegolottiDiagnosticsEndpoint
  )
  if (!configured) {
    return null
  }
  const url = new URL(configured)
  const hostname = url.hostname.toLowerCase().replace(/\.$/, '')
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    /(^|\.)(orca\.dev|onorca\.dev)$/.test(hostname)
  ) {
    return null
  }
  return url.href
}
