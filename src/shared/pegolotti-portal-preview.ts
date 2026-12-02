import { PEGOLOTTI_MCP_NAME } from './pegolotti-supplier-chat'
import {
  isPegolottiConnectorId,
  type PegolottiConnectorId,
  type PegolottiLiveSupplierId
} from './pegolotti'

export const PEGOLOTTI_PORTAL_PREVIEW_CHANNEL = 'pegolotti:portalPreview'
export type PegolottiPortalSupplierId = PegolottiLiveSupplierId

const PORTAL_TOOL_PREFIX = 'consulter_portail_connector_'

export function getPegolottiPortalToolName(id: PegolottiConnectorId): string {
  return PORTAL_TOOL_PREFIX + id.slice('connector-'.length)
}

export function getPegolottiPortalSupplier(
  tool: string | undefined
): PegolottiConnectorId | undefined {
  const name = tool?.startsWith(`${PEGOLOTTI_MCP_NAME}/`)
    ? tool.slice(PEGOLOTTI_MCP_NAME.length + 1)
    : tool
  if (!name?.startsWith(PORTAL_TOOL_PREFIX)) {
    return undefined
  }
  const id = `connector-${name.slice(PORTAL_TOOL_PREFIX.length)}`
  return isPegolottiConnectorId(id) ? id : undefined
}

export type PegolottiPortalPreviewRequest = { botId: string } & (
  | { sessionId: string; supplierId: PegolottiPortalSupplierId }
  | { sessionId?: never; supplierId?: never }
)

export type PegolottiPortalPreviewFrame = {
  jpegBase64: string
  url: string
  supplierId: PegolottiPortalSupplierId
  supplierName: string
  basketCatalogue?: true
}
