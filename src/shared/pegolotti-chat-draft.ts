import * as z from 'zod'

export const pegolottiChatDraftSchema = z.strictObject({
  text: z.string().trim().min(1).max(2_000),
  context: z.string().trim().min(1).max(8_000)
})

export const pegolottiChatDraftRegistrationSchema = z.strictObject({
  profileId: z.string().min(1).max(128),
  botId: z.string().min(1).max(128),
  sessionId: z.string().min(1).max(128),
  draft: pegolottiChatDraftSchema
})

export type PegolottiChatDraft = z.infer<typeof pegolottiChatDraftSchema>
export type PegolottiChatDraftRegistration = z.infer<typeof pegolottiChatDraftRegistrationSchema>
