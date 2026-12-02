import * as z from 'zod'

export const pegolottiConnectorRequestCardSchema = z.strictObject({
  kind: z.literal('connector-request'),
  profileId: z.string().min(1).max(128),
  name: z.string().min(1).max(80),
  agent: z.enum(['started', 'waiting']),
  task: z.strictObject({
    runId: z.string().min(1).max(128),
    taskId: z.string().regex(/^task_[a-f0-9]{12}$/u),
    status: z.enum(['pending', 'ready', 'dispatched', 'completed', 'failed', 'blocked'])
  })
})

export type PegolottiConnectorRequestCard = z.infer<typeof pegolottiConnectorRequestCardSchema>

export function readPegolottiConnectorRequestCard(
  text: string
): PegolottiConnectorRequestCard | undefined {
  if (text.length > 4096) {
    return undefined
  }
  try {
    return pegolottiConnectorRequestCardSchema.parse(JSON.parse(text))
  } catch {
    return undefined
  }
}
