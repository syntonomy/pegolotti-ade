import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type {
  PegolottiStoreReviewArticleRead,
  PegolottiStoreArticleReviewContext,
  PegolottiStoreReviewConclusion,
  PegolottiStoreReviewReceipt,
  PegolottiStoreReviewSearch
} from '../../shared/pegolotti-store-review'
import { pegolottiLiveSupplierIdSchema } from '../../shared/pegolotti-supplier-id-schema'
import { pegolottiToolResult } from './pegolotti-supplier-mcp-access'

export type PegolottiArticleReviewTools = {
  readArticle(
    articleId: string,
    review?: PegolottiStoreArticleReviewContext
  ): Promise<PegolottiStoreReviewArticleRead | null>
  searchSupplier(search: PegolottiStoreReviewSearch): Promise<void>
  conclude(conclusion: PegolottiStoreReviewConclusion): Promise<PegolottiStoreReviewReceipt>
}

export function registerPegolottiProductReviewCompletionTool(
  server: McpServer,
  review: PegolottiArticleReviewTools
): void {
  server.registerTool(
    'conclure_revue_article_magasin',
    {
      description:
        'Conclut la phase confiée de la revue automatique. local-duplicates exige la lecture et une décision étayée pour chaque voisin ; une fusion doit être appliquée. La revue catalogue exige une recherche réussie chez chaque fournisseur. Une erreur technique reste à reprendre.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false
      },
      inputSchema: {
        articleId: z.uuid(),
        revision: z.string().regex(/^[a-f0-9]{64}$/),
        phase: z.literal('local-duplicates').optional(),
        localRevision: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .optional(),
        results: z
          .array(
            z.object({
              articleId: z.uuid(),
              outcome: z.enum(['merged', 'distinct', 'unresolved']),
              evidence: z.string().trim().min(1).max(4000)
            })
          )
          .max(8)
          .optional(),
        outcome: z.enum(['reviewed', 'no-match', 'needs-review']),
        summary: z.string().trim().min(1).max(4000),
        incompleteReason: z.string().trim().min(1).max(1000).optional(),
        examinedSuppliers: z.array(pegolottiLiveSupplierIdSchema).min(1)
      }
    },
    async (conclusion) => {
      try {
        return pegolottiToolResult(await review.conclude(conclusion))
      } catch (error) {
        return {
          ...pegolottiToolResult(
            error instanceof Error ? error.message : 'La conclusion n’a pas pu être enregistrée.'
          ),
          isError: true as const
        }
      }
    }
  )
}
