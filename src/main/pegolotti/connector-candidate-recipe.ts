import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import {
  pegolottiConnectorLiveReadProofSchema,
  type PegolottiConnectorLiveReadProof,
  type PegolottiConnectorRecipeProof
} from '../../shared/pegolotti-connector-recipe-proof'
import { runPegolottiConnectorRecipe } from './connector-recipe'

export type ConnectorDocumentVerification = (
  taskId: string,
  manifest: PegolottiDeclarativeSupplierManifest,
  isCurrent: () => boolean
) => Promise<boolean | undefined>

export type ConnectorLiveReadVerification = (
  taskId: string,
  manifest: Parameters<typeof runPegolottiConnectorRecipe>[0],
  isCurrent: () => boolean
) => Promise<boolean | PegolottiConnectorLiveReadProof | undefined>

export async function verifyConnectorCandidateRecipe(
  manifest: Parameters<typeof runPegolottiConnectorRecipe>[0],
  taskId: string,
  isCurrent: () => boolean,
  verifyDocuments?: ConnectorDocumentVerification,
  verifyLiveRead?: ConnectorLiveReadVerification
): Promise<PegolottiConnectorRecipeProof | 'recipe-failed' | undefined> {
  try {
    const proof = await runPegolottiConnectorRecipe(manifest)
    if (!isCurrent()) {
      return undefined
    }
    if (manifest.version === 1 && manifest.prestashopDocuments) {
      if (!verifyDocuments) {
        return 'recipe-failed'
      }
      const verified = await verifyDocuments(taskId, manifest, isCurrent)
      if (verified !== true) {
        return verified === false ? 'recipe-failed' : undefined
      }
    }
    if (!isCurrent()) {
      return undefined
    }
    if (!verifyLiveRead) {
      return 'recipe-failed'
    }
    const liveRead = await verifyLiveRead(taskId, manifest, isCurrent)
    if (!isCurrent()) {
      return undefined
    }
    if (liveRead === undefined || liveRead === false) {
      return liveRead === false ? 'recipe-failed' : undefined
    }
    if (liveRead === true) {
      return proof
    }
    const verified = pegolottiConnectorLiveReadProofSchema.safeParse(liveRead)
    return verified.success ? { ...proof, liveRead: verified.data } : 'recipe-failed'
  } catch {
    return 'recipe-failed'
  }
}
