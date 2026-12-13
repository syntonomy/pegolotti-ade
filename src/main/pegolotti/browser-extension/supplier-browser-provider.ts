import { z } from 'zod'
import type { SupplierPortalPost } from '../supplier-portal-http-request'
import type { SupplierBrowserBridge } from './supplier-browser-bridge'
import type {
  SupplierBrowserDocument,
  SupplierBrowserPage
} from '../../../shared/pegolotti-browser-extension'

const pageSchema = z.object({ tabId: z.number().int().nonnegative(), url: z.string().url() })
const documentSchema = z.object({ url: z.string().url(), html: z.string().max(12 * 1024 * 1024) })
const responseSchema = z.object({
  url: z.string().url(),
  status: z.number().int().min(200).max(599),
  headers: z.record(z.string(), z.string()),
  body: z
    .string()
    .max(44 * 1024 * 1024)
    .regex(/^[A-Za-z0-9+/]*={0,2}$/)
})

export type SupplierBrowserProvider = {
  open(url: string, signal?: AbortSignal): Promise<SupplierBrowserPage>
  request(
    url: string,
    post?: SupplierPortalPost,
    accept?: string,
    signal?: AbortSignal
  ): Promise<Response>
  observe(url: string, signal?: AbortSignal): Promise<SupplierBrowserDocument>
  evaluate(tabId: number, expression: string, signal?: AbortSignal): Promise<unknown>
}

const providers = new Map<
  string,
  { bridge: SupplierBrowserBridge; provider: SupplierBrowserProvider }
>()

// A closed Chrome falls back to the built-in window, whose stored sign-in can reconnect alone.
export function getSupplierBrowserProvider(profileId: string): SupplierBrowserProvider | undefined {
  const entry = providers.get(profileId)
  const status = entry?.bridge.status()
  return status?.mode === 'extension' && status.connected ? entry?.provider : undefined
}

// Cart writes and checkout never fall back, so one cart never spans Chrome and the built-in window.
export function getSupplierBrowserCartProvider(
  profileId: string
): SupplierBrowserProvider | undefined {
  const entry = providers.get(profileId)
  return entry?.bridge.status().mode === 'extension' ? entry.provider : undefined
}

function supplierUrl(value: string): URL {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new Error('Adresse fournisseur non autorisée.')
  }
  return url
}

export function installSupplierBrowserProvider(
  profileId: string,
  bridge: SupplierBrowserBridge
): () => void {
  const tabs = new Map<number, { origin: string; epoch: number }>()
  const entry = {
    bridge,
    provider: {
      async open(value, signal) {
        const url = supplierUrl(value),
          epoch = bridge.epoch
        const page = pageSchema.parse(await bridge.command({ kind: 'open', url: url.href }, signal))
        if (epoch !== bridge.epoch || supplierUrl(page.url).origin !== url.origin) {
          throw new Error('Le navigateur fournisseur a changé pendant l’ouverture.')
        }
        tabs.set(page.tabId, { origin: url.origin, epoch })
        return page
      },
      async observe(value, signal) {
        const url = supplierUrl(value)
        const document = documentSchema.parse(
          await bridge.command({ kind: 'observe', url: url.href }, signal)
        )
        if (supplierUrl(document.url).origin !== url.origin) {
          throw new Error('La page fournisseur a changé pendant la lecture.')
        }
        return document
      },
      async evaluate(tabId, expression, signal) {
        const tab = tabs.get(tabId)
        if (!tab || tab.epoch !== bridge.epoch || expression.length > 200_000) {
          throw new Error('L’onglet fournisseur doit être rattaché à nouveau à Pegolotti.')
        }
        return bridge.command({ kind: 'evaluate', tabId, expression }, signal)
      },
      async request(value, post, accept, signal) {
        const url = supplierUrl(value)
        if (post && post.body.length > 2 * 1024 * 1024) {
          throw new Error('Demande fournisseur trop volumineuse.')
        }
        const raw = await bridge.command(
          {
            kind: 'request',
            url: url.href,
            method: post ? 'POST' : 'GET',
            ...(post ? { body: post.body, contentType: post.contentType, ajax: post.ajax } : {}),
            accept: post?.accept ?? accept
          },
          signal
        )
        const data = responseSchema.parse(raw)
        if (supplierUrl(data.url).href !== url.href) {
          throw new Error('Redirection fournisseur non autorisée.')
        }
        const bytes = Buffer.from(data.body, 'base64')
        if (bytes.length > 32 * 1024 * 1024) {
          throw new Error('Document fournisseur trop volumineux.')
        }
        const headers = new Headers()
        for (const name of ['content-type', 'content-length', 'retry-after']) {
          if (data.headers[name]) {
            headers.set(name, data.headers[name])
          }
        }
        const response = new Response(
          [204, 205, 304].includes(data.status) ? null : new Uint8Array(bytes),
          {
            status: data.status,
            headers
          }
        )
        Object.defineProperties(response, {
          url: { value: url.href },
          redirected: { value: false }
        })
        return response
      }
    } satisfies SupplierBrowserProvider
  }
  providers.set(profileId, entry)
  return () => {
    if (providers.get(profileId) === entry) {
      providers.delete(profileId)
    }
    tabs.clear()
  }
}
