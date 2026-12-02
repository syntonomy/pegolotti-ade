import * as z from 'zod'
import { isOrcaSessionId } from './agent-session/identity/orca-session-address'

const roleName = z.string().trim().min(1).max(160).optional()
const orchestrationId = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[\w-]+$/)

export const nativeDelegation = z.object({
  runId: orchestrationId,
  taskId: orchestrationId,
  taskStatus: z.enum(['pending', 'ready', 'dispatched', 'completed', 'failed', 'blocked']),
  dispatchId: orchestrationId.nullable(),
  dispatchStatus: z
    .enum(['pending', 'dispatched', 'completed', 'failed', 'circuit_broken'])
    .nullable(),
  recipientSessionId: z.uuid().refine(isOrcaSessionId),
  delegatorName: roleName,
  recipientName: roleName
})

export const consistentDispatch = ({
  dispatchId,
  dispatchStatus
}: z.infer<typeof nativeDelegation>) => (dispatchId === null) === (dispatchStatus === null)

export function readNativeDelegation<Result>(
  text: string,
  kind: string,
  schema: z.ZodType<Result>
): Result | undefined {
  if (text.length > 4_096) {
    return undefined
  }
  try {
    return schema.safeParse({ ...JSON.parse(text), kind }).data
  } catch {
    return undefined
  }
}
