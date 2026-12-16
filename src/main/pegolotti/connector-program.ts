import { connectorProgramWriteSchema, connectorProgramForm } from './connector-program-write'
import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import type { ConnectorProgramRole } from '../../shared/pegolotti-connector-program'
import { connectorRouteOrigin } from '../../shared/pegolotti-connector-linked-site'
import {
  connectorManifestReadOrigin,
  connectorProgramReadUrl
} from './connector-program-read-route'
import { runConnectorProgram } from './connector-program-runtime'
import { SupplierPortalContractError } from './supplier-failure-log'
import { sameSupplierOrigin } from './supplier-portal-origin'
import { requireSupplierResponse } from './supplier-response-status'
import { connectorProgramRouteDiagnostic } from './connector-program-route-diagnostic'
import { currentPegolottiDatabaseAuthority } from './database-worker/pegolotti-database-authority'
import { withSupplierPortalReadAttempt } from './supplier-portal-read-attempt'
import { inSupplierPortalPass } from './supplier-portal-pass'
import {
  rememberConnectorProgramRead,
  type ConnectorProgramReadCache
} from './connector-program-read-cache'
export { connectorProgramIdentity } from './connector-program-runtime'

type Transport = {
  read: (path: string, accept?: string) => Promise<Response>
  readRenderedDocument?: (path: string) => Promise<string>
  postCart?: (path: string, body: URLSearchParams) => Promise<Response>
  postJson?: (path: string, body: unknown) => Promise<Response>
}

export async function runSupplierConnectorProgram(
  manifest: PegolottiDeclarativeSupplierManifest,
  role: ConnectorProgramRole,
  input: unknown,
  transport: Transport,
  authorizeWrite?: () => void | Promise<void>,
  readCache?: ConnectorProgramReadCache
): Promise<unknown> {
  const program = manifest.programs?.[role]
  if (!program) {
    throw new SupplierPortalContractError('Le programme demandé n’est pas livré.')
  }
  let requests = 0
  const authorities = currentPegolottiDatabaseAuthority()
  let bytes = 0
  let written = false
  let route: ReturnType<typeof connectorProgramRouteDiagnostic>
  // A collection or catalogue pass is bounded pass-wide; proofs and owner reads stay strict.
  const requestLimit = inSupplierPortalPass() ? 10_000 : 128
  const budget = () => {
    if (++requests > requestLimit) {
      throw new Error('program-request-limit')
    }
  }
  const readUrl = (path: string) => {
    route = connectorProgramRouteDiagnostic(role, path, manifest.origin)
    const url = connectorProgramReadUrl(manifest, role, path)
    if (!url) {
      throw new Error('program-route-rejected')
    }
    route = connectorProgramRouteDiagnostic(role, url.href, manifest.origin)
    return url
  }
  const response = async (reply: Response) => {
    requireSupplierResponse(reply)
    const body = await reply.text()
    bytes += Buffer.byteLength(body)
    if (Buffer.byteLength(body) > 8 * 1024 * 1024 || bytes > 32 * 1024 * 1024) {
      throw new Error('program-response-limit')
    }
    return {
      url: reply.url,
      status: reply.status,
      contentType: reply.headers.get('content-type'),
      body
    }
  }
  const read = async (path: string, assertActive = () => {}) => {
    const current = () => {
      assertActive()
      for (const authority of authorities) {
        authority()
      }
    }
    let requestRoute = connectorProgramRouteDiagnostic(role, path, manifest.origin)
    try {
      current()
      const target = readUrl(path)
      requestRoute = connectorProgramRouteDiagnostic(role, target.href, manifest.origin)
      const cached = readCache?.replies.get(target.href)
      if (cached) {
        return cached
      }
      budget()
      const reply = await withSupplierPortalReadAttempt(
        (retry) => {
          current()
          if (retry) {
            budget()
          }
        },
        () => transport.read(target.href)
      )
      current()
      if (reply.url && !connectorProgramReadUrl(manifest, role, reply.url)) {
        requestRoute = connectorProgramRouteDiagnostic(role, reply.url, manifest.origin)
        throw new Error('program-redirect-rejected')
      }
      const result = await response(reply)
      current()
      if (readCache) {
        rememberConnectorProgramRead(readCache, target.href, result)
      }
      return result
    } catch (error) {
      if (error instanceof Error && requestRoute) {
        Object.assign(error, { connectorProgramRoute: requestRoute })
      }
      throw error
    }
  }
  return runConnectorProgram(program, input, {
    resolve(request) {
      if (
        !request ||
        typeof request !== 'object' ||
        !('value' in request) ||
        typeof request.value !== 'string'
      ) {
        throw new Error('program-resolve-rejected')
      }
      const base =
        'base' in request && typeof request.base === 'string'
          ? request.base
          : input && typeof input === 'object' && 'path' in input && typeof input.path === 'string'
            ? input.path
            : '/'
      const origin = connectorManifestReadOrigin(manifest, base)
      const url =
        origin && connectorManifestReadOrigin(manifest, new URL(request.value, origin).href)
      if (!url || url.href.length > 2000) {
        throw new Error('program-resolve-rejected')
      }
      return url.href
    },
    read,
    async readMany(paths, assertActive) {
      const current = () => {
        assertActive()
        for (const authority of authorities) {
          authority()
        }
      }
      current()
      paths.forEach(readUrl)
      const results: Awaited<ReturnType<typeof read>>[] = []
      let next = 0
      let failed = false
      let failure: unknown
      const worker = async () => {
        while (!failed && next < paths.length) {
          const index = next++
          try {
            current()
            results[index] = await read(paths[index]!, current)
            current()
          } catch (error) {
            if (!failed) {
              failed = true
              failure = error
            }
          }
        }
      }
      await Promise.all(Array.from({ length: Math.min(3, paths.length) }, worker))
      if (failed) {
        throw failure
      }
      current()
      return results
    },
    async render(path) {
      budget()
      const target = readUrl(path)
      if (!transport.readRenderedDocument) {
        throw new Error('program-render-unavailable')
      }
      const body = await transport.readRenderedDocument(target.href)
      const reply = new Response(body, { headers: { 'content-type': 'text/html' } })
      Object.defineProperty(reply, 'url', { value: target.href })
      return response(reply)
    },
    ...(role === 'cartChange' &&
      authorizeWrite && {
        async write(value: unknown, assertActive: () => void) {
          assertActive()
          budget()
          const request = connectorProgramWriteSchema.parse(value)
          // Writes stay on the single origin serving the cart, like its routes.
          const target = sameSupplierOrigin(
            request.path,
            connectorRouteOrigin(manifest, 'cartMutation')
          )
          const paths = [
            manifest.routes.cartMutation,
            ...Object.values(manifest.cartWrites ?? {}).map((operation) => operation?.path)
          ]
          if (
            written ||
            !target ||
            target.hash ||
            target.search ||
            !paths.includes(target.pathname) ||
            Buffer.byteLength(JSON.stringify(request.body)) > 64 * 1024
          ) {
            throw new Error('program-write-rejected')
          }
          written = true
          await authorizeWrite()
          assertActive()
          const reply =
            request.encoding === 'json'
              ? await transport.postJson?.(target.href, request.body)
              : await transport.postCart?.(target.href, connectorProgramForm(request.body))
          if (!reply) {
            throw new Error('program-write-unavailable')
          }
          return response(reply)
        }
      })
  }).catch((error: unknown) => {
    if (error instanceof Error && route && !('connectorProgramRoute' in error)) {
      Object.assign(error, { connectorProgramRoute: route })
    }
    throw error
  })
}
