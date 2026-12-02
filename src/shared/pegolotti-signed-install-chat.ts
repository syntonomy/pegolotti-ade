import * as z from 'zod'
import { isValidAppVersion } from './app-lifecycle/identity/app-version'

export const PEGOLOTTI_PREPARE_SIGNED_INSTALL_TOOL = 'preparer_installation_signee'
export const pegolottiPrepareSignedInstallInput = z.strictObject({ incident: z.uuid() })

const identity = z.string().min(1).max(256)
const commit = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u)
const version = z.string().max(100).refine(isValidAppVersion)

export const pegolottiSignedReleaseSourceSchema = z.strictObject({
  profileId: identity,
  incidentId: z.uuid(),
  taskId: identity,
  dispatchId: identity,
  baseCommit: commit,
  commit
})

export const pegolottiVerifiedSignedInstallSchema = pegolottiSignedReleaseSourceSchema.extend({
  proofSha256: z.string().regex(/^[a-f0-9]{64}$/u),
  candidateVersion: version,
  incumbentVersion: version
})

export const pegolottiSignedInstallChatCardSchema = z.discriminatedUnion('stage', [
  pegolottiSignedReleaseSourceSchema.extend({
    kind: z.literal('signed-install'),
    stage: z.literal('verification-required')
  }),
  pegolottiVerifiedSignedInstallSchema.extend({
    kind: z.literal('signed-install'),
    stage: z.literal('verified')
  })
])

export type PegolottiSignedReleaseSource = z.infer<typeof pegolottiSignedReleaseSourceSchema>
export type PegolottiVerifiedSignedInstall = z.infer<typeof pegolottiVerifiedSignedInstallSchema>
export type PegolottiSignedInstallChatCard = z.infer<typeof pegolottiSignedInstallChatCardSchema>

export function readPegolottiSignedInstallChatCard(
  text: string
): PegolottiSignedInstallChatCard | undefined {
  if (text.length > 4_096) {
    return undefined
  }
  try {
    return pegolottiSignedInstallChatCardSchema.safeParse(JSON.parse(text)).data
  } catch {
    return undefined
  }
}
