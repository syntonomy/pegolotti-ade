export type PegolottiBrowserExtensionMode = 'pegolotti' | 'extension'

export type PegolottiBrowserExtensionStatus = {
  available: boolean
  mode: PegolottiBrowserExtensionMode
  connected: boolean
  device: { id: string; name: string; pairedAt: number } | null
}

export type PegolottiBrowserPairing = { code: string; expiresAt: number }

export type SupplierBrowserCommand =
  | { kind: 'open'; url: string }
  | {
      kind: 'request'
      url: string
      method: 'GET' | 'POST'
      body?: string
      contentType?: string
      accept?: string
      ajax?: boolean
    }
  | { kind: 'observe'; url: string }
  | { kind: 'evaluate'; tabId: number; expression: string }

export type SupplierBrowserPage = { tabId: number; url: string }
export type SupplierBrowserDocument = { url: string; html: string }
export type SupplierBrowserResponse = {
  url: string
  status: number
  headers: Record<string, string>
  body: string
}
