import type { TaskRow } from '../runtime/orchestration/db/orchestration-records'

const cancellationKind = 'pegolotti-connector-request-cancelled'
const cancellationLine = 'Pegolotti ADE: demande fournisseur annulée'

export function readPegolottiConnectorCancellation(
  result: string | null
): { previousResult: string | null; confirmed: boolean; interruptedResult?: string } | null {
  if (!result) {
    return null
  }
  try {
    const value: unknown = JSON.parse(result)
    return value &&
      typeof value === 'object' &&
      'kind' in value &&
      value.kind === cancellationKind &&
      'previousResult' in value &&
      (typeof value.previousResult === 'string' || value.previousResult === null)
      ? {
          previousResult: value.previousResult,
          confirmed: 'confirmed' in value && value.confirmed === true,
          ...('interruptedResult' in value &&
            typeof value.interruptedResult === 'string' && {
              interruptedResult: value.interruptedResult
            })
        }
      : null
  } catch {
    return null
  }
}

export function isPegolottiConnectorRequestCancelled(
  task: Pick<TaskRow, 'spec' | 'result'> | undefined
): boolean {
  return (
    Boolean(task?.spec.split('\n').includes(cancellationLine)) ||
    readPegolottiConnectorCancellation(task?.result ?? null) !== null
  )
}

export function pegolottiConnectorCancellationSpec(spec: string, cancelled: boolean): string {
  const lines = spec.split('\n').filter((line) => line !== cancellationLine)
  return cancelled ? [...lines, cancellationLine].join('\n') : lines.join('\n')
}

export function pegolottiConnectorCancellationResult(
  task: Pick<TaskRow, 'result'>,
  confirmed = false,
  interruptedResult?: string
): string {
  const prior = readPegolottiConnectorCancellation(task.result)
  return JSON.stringify({
    kind: cancellationKind,
    previousResult: prior ? prior.previousResult : task.result,
    confirmed,
    ...(interruptedResult && { interruptedResult })
  })
}
