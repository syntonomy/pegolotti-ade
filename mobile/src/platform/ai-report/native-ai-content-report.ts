import { pegolottiAiReportSchema } from '../../../../src/shared/pegolotti-ai-report'
import { submitAiContentReport } from '../../ai-report/submit-ai-content-report'

export function createNativeAiContentReportServer() {
  const lifetime = new AbortController()
  return {
    serve: (params: unknown) => {
      const report = pegolottiAiReportSchema.parse(params)
      return submitAiContentReport(
        {
          description: report.description,
          excerpt: report.excerpt ?? '',
          includeExcerpt: report.excerpt !== undefined
        },
        lifetime.signal
      )
    },
    dispose: () => lifetime.abort()
  }
}
