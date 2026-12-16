import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { z } from 'zod'
import { parsePegolottiConnectorPortal } from './connector-request-input'
import type { SupplierCommercialCandidate } from './supplier-login-commercial-destination'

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
