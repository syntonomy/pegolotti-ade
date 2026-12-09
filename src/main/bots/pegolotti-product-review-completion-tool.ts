import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type {
  PegolottiStoreReviewArticleRead,
  PegolottiStoreReviewConclusion,
  PegolottiStoreReviewSearch
} from '../../shared/pegolotti-store-review'
import { pegolottiLiveSupplierIdSchema } from '../../shared/pegolotti-supplier-id-schema'
import { pegolottiToolResult } from './pegolotti-supplier-mcp-access'

export type PegolottiArticleReviewTools = {
  readArticle(articleId: string): Promise<PegolottiStoreReviewArticleRead | null>
  searchSupplier(search: PegolottiStoreReviewSearch): Promise<void>
  conclude(conclusion: PegolottiStoreReviewConclusion): Promise<void>
}

export function registerPegolottiProductReviewCompletionTool(
  server: McpServer,
  review: PegolottiArticleReviewTools
): void {
  server.registerTool(
    'conclure_revue_article_magasin',
    {
      description:
        'Enregistre le résultat métier de la revue automatique pour l’article et la révision confiés. Nécessite sa lecture et une recherche réussie chez chaque fournisseur. Une erreur de lecture reste à reprendre et ne permet pas de conclure.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false
      },
      inputSchema: {
        articleId: z.uuid(),
        revision: z.string().regex(/^[a-f0-9]{64}$/),
        outcome: z.enum(['reviewed', 'no-match', 'needs-review']),
        summary: z.string().trim().min(1).max(4000),
        incompleteReason: z.string().trim().min(1).max(1000).optional(),
        examinedSuppliers: z.array(pegolottiLiveSupplierIdSchema).min(1)
      }
    },
    async (conclusion) => {
      try {
        await review.conclude(conclusion)
        return pegolottiToolResult({
          articleId: conclusion.articleId,
          revision: conclusion.revision,
          outcome: conclusion.outcome,
          recorded: true
        })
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
