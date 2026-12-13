import * as z from 'zod'

/** Agents Pegolotti starts on its own from supplier events, each with an owner switch. */
export const PEGOLOTTI_AUTO_WORK_AGENTS = [
  'conditions',
  'purchasing',
  'suppliers',
  'products'
] as const
export type PegolottiAutoWorkAgent = (typeof PEGOLOTTI_AUTO_WORK_AGENTS)[number]

export type PegolottiAgentAutoWork = Record<PegolottiAutoWorkAgent, boolean>

export const pegolottiAgentAutoWorkUpdateSchema = z.strictObject({
  profileId: z.string().min(1).max(128),
  agent: z.enum(PEGOLOTTI_AUTO_WORK_AGENTS),
  enabled: z.boolean()
})

export type PegolottiAgentAutoWorkApi = {
  agentAutoWork(): Promise<PegolottiAgentAutoWork>
  setAgentAutoWork(
    input: z.infer<typeof pegolottiAgentAutoWorkUpdateSchema>
  ): Promise<PegolottiAgentAutoWork>
}
