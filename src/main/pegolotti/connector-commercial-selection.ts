import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { z } from 'zod'
import { parsePegolottiConnectorPortal } from './connector-request-input'
import type { SupplierCommercialCandidate } from './supplier-login-commercial-destination'
import type { ConnectorLinkedOriginRecord } from './connector-portal-registry'
import { sameSiteConnectorIdentityOrigins } from './connector-portal-identity-origins'

const selectionPrefix = 'Destination commerciale observée '
const selectionSchema = z.strictObject({
  seedOrigin: z.string(),
  url: z.string(),
  sourceUrl: z.string(),
  siteRef: z.string().regex(/^[a-f0-9]{24}$/),
  proof: z.enum(['link', 'redirect', 'public-page'])
})

export function readConnectorCommercialSelection(spec: string, seedOrigin: string) {
  const lines = spec.split('\n').filter((line) => line.startsWith(selectionPrefix))
  if (lines.length !== 1) {
    return null
  }
  try {
    const parsed = selectionSchema.safeParse(JSON.parse(lines[0].slice(selectionPrefix.length)))
    if (!parsed.success) {
      return null
    }
    const selected = parsed.data
    const portal = parsePegolottiConnectorPortal(selected.url)
    const source = parsePegolottiConnectorPortal(selected.sourceUrl)
    return portal && source && selected.seedOrigin === seedOrigin
      ? { origin: portal.origin, portal: portal.href }
      : null
  } catch {
    return null
  }
}

function updateConnectorTaskSpec(
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>,
  taskId: string,
  isCurrent: () => boolean,
  edit: (spec: string) => string | null
): void {
  const db = runtime.getOrchestrationDb()
  const task = db.getTask(taskId)
  if (!task || !isCurrent() || !['ready', 'dispatched'].includes(task.status)) {
    throw new Error('La demande de connecteur a changé.')
  }
  const spec = edit(task.spec)
  if (spec === null || spec === task.spec) {
    return
  }
  const result = db.db
    .prepare('UPDATE tasks SET spec = ? WHERE id = ? AND run_id = ? AND status = ? AND spec = ?')
    .run(spec, task.id, task.run_id, task.status, task.spec)
  if (result.changes !== 1 || !isCurrent()) {
    throw new Error('La demande de connecteur a changé pendant la sélection.')
  }
}

export function recordConnectorCommercialSelection(
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>,
  taskId: string,
  seedOrigin: string,
  candidate: SupplierCommercialCandidate,
  isCurrent: () => boolean
): void {
  updateConnectorTaskSpec(runtime, taskId, isCurrent, (current) => {
    const previous = readConnectorCommercialSelection(current, seedOrigin)
    if (previous && previous.origin === candidate.origin && previous.portal === candidate.url) {
      return null
    }
    const specification = current
      .split('\n')
      .filter((line) => !line.startsWith(selectionPrefix))
      .join('\n')
    const spec = `${specification}\n${selectionPrefix}${JSON.stringify({
      seedOrigin,
      url: candidate.url,
      sourceUrl: candidate.sourceUrl,
      siteRef: candidate.siteRef,
      proof: candidate.proof
    })}`
    if (!readConnectorCommercialSelection(spec, seedOrigin)) {
      throw new Error('La destination commerciale observée est invalide.')
    }
    return spec
  })
}

const linkedPrefix = 'Boutique liée observée '
const linkedSchema = z.strictObject({ origin: z.string(), url: z.string(), sourceUrl: z.string() })

export function readConnectorLinkedOrigins(spec: string): ConnectorLinkedOriginRecord[] {
  // A shop later seen signing in was revoked and is never restored or delivered.
  const identity = storedIdentityHosts(spec)
  return spec
    .split('\n')
    .filter((line) => line.startsWith(linkedPrefix))
    .flatMap((line) => {
      try {
        const parsed = linkedSchema.safeParse(JSON.parse(line.slice(linkedPrefix.length)))
        const url = parsed.success ? parsePegolottiConnectorPortal(parsed.data.url) : null
        const source = parsed.success ? parsePegolottiConnectorPortal(parsed.data.sourceUrl) : null
        return parsed.success &&
          url &&
          source &&
          url.origin === parsed.data.origin &&
          !identity.includes(parsed.data.origin)
          ? [parsed.data]
          : []
      } catch {
        return []
      }
    })
    .slice(0, 4)
}

/** Adds or refreshes one linked shop of the task, keeping the admission order restoration needs. */
export function recordConnectorLinkedOrigin(
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>,
  taskId: string,
  linked: ConnectorLinkedOriginRecord,
  isCurrent: () => boolean
): void {
  updateConnectorTaskSpec(runtime, taskId, isCurrent, (current) => {
    const saved = readConnectorLinkedOrigins(current)
    const records = saved.some(({ origin }) => origin === linked.origin)
      ? saved.map((entry) => (entry.origin === linked.origin ? linked : entry))
      : [...saved, linked]
    const lines = current.split('\n').filter((line) => !line.startsWith(linkedPrefix))
    const spec = [...lines, ...records.map((entry) => linkedPrefix + JSON.stringify(entry))].join(
      '\n'
    )
    if (readConnectorLinkedOrigins(spec).length !== records.length) {
      throw new Error('La boutique liée observée est invalide.')
    }
    return spec
  })
}

const identityPrefix = 'Services d’identité observés '

function storedIdentityHosts(spec: string): string[] {
  const line = spec.split('\n').find((entry) => entry.startsWith(identityPrefix))
  try {
    const parsed = z
      .array(z.string())
      .max(8)
      .safeParse(JSON.parse(line?.slice(identityPrefix.length) ?? '[]'))
    return parsed.success ? parsed.data : []
  } catch {
    return []
  }
}

export function readConnectorIdentityOrigins(spec: string, origin: string): string[] {
  return sameSiteConnectorIdentityOrigins(origin, storedIdentityHosts(spec))
}

/** Keeps the task's same-site identity hosts so a restored session still refuses them as shops. */
export function recordConnectorIdentityOrigins(
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>,
  taskId: string,
  origin: string,
  origins: readonly string[],
  isCurrent: () => boolean
): void {
  updateConnectorTaskSpec(runtime, taskId, isCurrent, (current) => {
    const kept = sameSiteConnectorIdentityOrigins(
      origin,
      new Set([...readConnectorIdentityOrigins(current, origin), ...origins])
    )
    const lines = current.split('\n').filter((line) => !line.startsWith(identityPrefix))
    if (!kept.length) {
      return null
    }
    // A shop seen signing in loses its saved admission with the same write.
    const spec = [...lines, identityPrefix + JSON.stringify(kept)].join('\n')
    const linked = readConnectorLinkedOrigins(spec).map(
      (entry) => linkedPrefix + JSON.stringify(entry)
    )
    return [...spec.split('\n').filter((line) => !line.startsWith(linkedPrefix)), ...linked].join(
      '\n'
    )
  })
}

/** The task's current linked shops and identity hosts, read again rather than from a snapshot. */
export function readConnectorTaskLinkedRecords(
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>,
  taskId: string,
  origin: string
) {
  const spec = runtime.getOrchestrationDb().getTask(taskId)?.spec
  return spec === undefined
    ? null
    : {
        linkedOrigins: readConnectorLinkedOrigins(spec),
        identityOrigins: readConnectorIdentityOrigins(spec, origin)
      }
}
