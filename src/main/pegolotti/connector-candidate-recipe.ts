import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import {
  pegolottiConnectorLiveReadProofSchema,
  type PegolottiConnectorLiveReadProof,
  type PegolottiConnectorRecipeProof
} from '../../shared/pegolotti-connector-recipe-proof'
import { runPegolottiConnectorRecipe } from './connector-recipe'
import { connectorRecipeDiagnostic, type ConnectorRecipeStage } from './connector-recipe-diagnostic'
import {
  pegolottiConnectorRecipeDiagnosticSchema,
  type PegolottiConnectorRecipeDiagnostic
} from '../../shared/pegolotti-connector-recipe-diagnostic'

export type ConnectorDocumentVerification = (
  taskId: string,
  manifest: PegolottiDeclarativeSupplierManifest,
  isCurrent: () => boolean
) => Promise<boolean | undefined>

export type ConnectorLiveReadVerification = (
  taskId: string,
  manifest: Parameters<typeof runPegolottiConnectorRecipe>[0],
  isCurrent: () => boolean,
  recipe?: PegolottiConnectorRecipeProof
) => Promise<boolean | PegolottiConnectorLiveReadProof | undefined>

export async function verifyConnectorCandidateRecipe(
  manifest: Parameters<typeof runPegolottiConnectorRecipe>[0],
  taskId: string,
  isCurrent: () => boolean,
  verifyDocuments?: ConnectorDocumentVerification,
  verifyLiveRead?: ConnectorLiveReadVerification,
  onFailure?: (diagnostic: PegolottiConnectorRecipeDiagnostic) => void
): Promise<PegolottiConnectorRecipeProof | 'recipe-failed' | undefined> {
  let stage: ConnectorRecipeStage = 'protocol'
  const failed = (error: unknown) => {
    const native = connectorRecipeDiagnostic(error, stage)
    const diagnostic = pegolottiConnectorRecipeDiagnosticSchema.safeParse(native)
    if (isCurrent()) {
      onFailure?.(
        diagnostic.success
          ? diagnostic.data
          : {
              stage: native.stage,
              code: native.code,
              message: native.message.slice(0, 2000)
            }
      )
    }
    return isCurrent() ? ('recipe-failed' as const) : undefined
  }
  try {
    const proof = await runPegolottiConnectorRecipe(manifest)
    if (!isCurrent()) {
      return undefined
    }
    if (manifest.version === 1 && manifest.prestashopDocuments) {
      stage = 'documents'
      if (!verifyDocuments) {
        return failed(new Error('La vérification native des documents est indisponible.'))
      }
      const verified = await verifyDocuments(taskId, manifest, isCurrent)
      if (verified !== true) {
        return verified === false
          ? failed(new Error('Les documents n’ont pas été vérifiés.'))
          : undefined
      }
    }
    if (!isCurrent()) {
      return undefined
    }
    stage = 'portal'
    if (!verifyLiveRead) {
      return failed(new Error('La vérification native du portail est indisponible.'))
    }
    const liveRead = await verifyLiveRead(taskId, manifest, isCurrent, proof)
    if (!isCurrent()) {
      return undefined
    }
    if (liveRead === undefined || liveRead === false) {
      return liveRead === false
        ? failed(new Error('La lecture native du portail a été refusée.'))
        : undefined
    }
    if (liveRead === true) {
      return proof
    }
    const verified = pegolottiConnectorLiveReadProofSchema.safeParse(liveRead)
    return verified.success ? { ...proof, liveRead: verified.data } : failed(verified.error)
  } catch (error) {
    return failed(error)
  }
}
