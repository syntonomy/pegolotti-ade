import { pegolottiToolResult } from './pegolotti-supplier-mcp-access'

export function productProposalFailure(error: unknown) {
  const stale =
    error instanceof Error && 'code' in error && error.code === 'PEGOLOTTI_STORE_MATCH_STALE'
  return {
    ...pegolottiToolResult(
      stale
        ? {
            code: error.code,
            retryable: true,
            next: 'relire-article-et-catalogues-puis-reprendre',
            message: error.message
          }
        : 'La proposition n’a pas été enregistrée. Vérifie les références, les accès et l’état du chat.'
    ),
    isError: true
  }
}
