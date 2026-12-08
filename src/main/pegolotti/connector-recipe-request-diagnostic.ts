import { attribute, elements, parseHtml } from './supplier-html'
import { connectorProgramRoles } from '../../shared/pegolotti-connector-program'
import { connectorProgramRouteDiagnostic } from './connector-program-route-diagnostic'
import { connectorProgramFailureDiagnostic } from './connector-program-failure-diagnostic'
import { connectorProgramSourcePosition } from './connector-program-source-position'

export type ConnectorRecipeRequest = {
  route: string
  queryKeys: string[]
  responseKeys?: string[]
  role?: string
  failureCode?: string
  sourcePosition?: { line: number; column?: number }
}

export class ConnectorRecipeRequestFailure extends Error {
  constructor(
    readonly code: 'fixture-request-missing' | 'fixture-catalogue-incomplete',
    readonly request: ConnectorRecipeRequest | undefined
  ) {
    super(
      code === 'fixture-request-missing'
        ? 'Appel inattendu pendant la recette isolée. Ajoute une réponse fictive adaptée à cette route dans recipe.programReads.'
        : 'Le catalogue de recette est incomplet. Vérifie la dernière réponse fictive et les champs attendus par le programme.'
    )
  }
}

export function connectorRecipeRequest(value: string, origin: string): ConnectorRecipeRequest {
  const context = connectorProgramRouteDiagnostic('catalogue', value, origin)
  return {
    route: context?.path ?? ':invalid',
    queryKeys: context?.queryKeys ?? []
  }
}

export function connectorRecipeProgramRequest(error: unknown): ConnectorRecipeRequest | undefined {
  const metadata =
    error && typeof error === 'object' && 'connectorProgramRoute' in error
      ? error.connectorProgramRoute
      : undefined
  if (
    !metadata ||
    typeof metadata !== 'object' ||
    !('path' in metadata) ||
    typeof metadata.path !== 'string'
  ) {
    return undefined
  }
  const query =
    'queryKeys' in metadata && Array.isArray(metadata.queryKeys)
      ? metadata.queryKeys.filter((key): key is string => typeof key === 'string')
      : []
  const role =
    'role' in metadata ? connectorProgramRoles.find((role) => role === metadata.role) : undefined
  const path = `${metadata.path}?${new URLSearchParams(query.map((key) => [key, '']))}`
  const sourcePosition = connectorProgramSourcePosition(error)
  return {
    ...connectorRecipeRequest(path, 'https://fixture.invalid'),
    role,
    failureCode: connectorProgramFailureDiagnostic(error),
    ...(sourcePosition && { sourcePosition })
  }
}

function responseKeys(body: string): string[] {
  const found = new Set<string>()
  const inspect = (value: unknown, prefix = '', depth = 0) => {
    if (!value || typeof value !== 'object' || depth > 3 || found.size >= 48) {
      return
    }
    if (Array.isArray(value)) {
      inspect(value[0], `${prefix}[]`, depth + 1)
      return
    }
    for (const [key, child] of Object.entries(value).slice(0, 24)) {
      const path = prefix ? `${prefix}.${key}` : key
      if (/^@?[A-Za-z0-9_.[\]-]{1,160}$/.test(path)) {
        found.add(path)
      }
      inspect(child, path, depth + 1)
    }
  }
  try {
    inspect(JSON.parse(body))
  } catch {
    for (const node of elements(parseHtml(body), () => true).slice(0, 120)) {
      for (const key of Object.keys(node.properties)) {
        found.add(`@${key}`)
        const value = attribute(node, key)
        if (value?.startsWith('{') || value?.startsWith('[')) {
          try {
            inspect(JSON.parse(value), `@${key}`)
          } catch {
            /* Non-JSON attributes are not data. */
          }
        }
        if (found.size >= 48) {
          return [...found].slice(0, 48)
        }
      }
    }
  }
  return [...found].slice(0, 48)
}

export function createConnectorRecipeRequestDiagnostics(origin: string) {
  let latest: ConnectorRecipeRequest | undefined
  let failed: ConnectorRecipeRequest | undefined
  return {
    request(value: string) {
      latest = connectorRecipeRequest(value, origin)
    },
    missing() {
      failed ??= latest
      return new ConnectorRecipeRequestFailure('fixture-request-missing', latest)
    },
    incomplete() {
      return new ConnectorRecipeRequestFailure('fixture-catalogue-incomplete', failed ?? latest)
    },
    programFailure(role: string, error: unknown) {
      const request = connectorRecipeProgramRequest(error) ?? latest
      failed = request && {
        ...request,
        ...(request.route === latest?.route && { responseKeys: latest.responseKeys }),
        role
      }
    },
    async response(reply: Response) {
      if (!/^(?:text\/html|application\/json)\b/i.test(reply.headers.get('content-type') ?? '')) {
        return reply
      }
      const request = reply.url ? connectorRecipeRequest(reply.url, origin) : latest
      const body = await reply.clone().text()
      if (request) {
        latest = { ...request, responseKeys: responseKeys(body.slice(0, 128 * 1024)) }
      }
      return reply
    }
  }
}
