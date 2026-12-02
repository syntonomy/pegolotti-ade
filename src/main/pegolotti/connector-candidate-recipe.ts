import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import type { PegolottiConnectorRecipeProof } from '../../shared/pegolotti-connector-recipe-proof'
import { runPegolottiConnectorRecipe } from './connector-recipe'

export type ConnectorDocumentVerification = (
  taskId: string,
  manifest: PegolottiDeclarativeSupplierManifest,
  isCurrent: () => boolean
) => Promise<boolean | undefined>

export async function verifyConnectorCandidateRecipe(
  manifest: Parameters<typeof runPegolottiConnectorRecipe>[0],
  taskId: string,
  isCurrent: () => boolean,
  verifyDocuments?: ConnectorDocumentVerification
): Promise<PegolottiConnectorRecipeProof | 'recipe-failed' | undefined> {
  try {
    const proof = await runPegolottiConnectorRecipe(manifest)
    if (manifest.version === 1 && manifest.prestashopDocuments) {
      if (!verifyDocuments) {
        return 'recipe-failed'
      }
      const verified = await verifyDocuments(taskId, manifest, isCurrent)
      if (verified !== true) {
        return verified === false ? 'recipe-failed' : undefined
      }
    }
    return proof
  } catch {
    return 'recipe-failed'
  }
}
