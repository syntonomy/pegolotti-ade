import { useCallback } from 'react'
import { pegolottiAiReportSchema } from '../../../../src/shared/pegolotti-ai-report'
import type {
  AiContentReportInput,
  AiContentReportResult
} from '../../ai-report/submit-ai-content-report'
import { useNativeVerbs } from '../../mobile-web-shell/bridge/native-capabilities/use-native-verbs'

export function useAiContentReport(): (
  input: AiContentReportInput,
  signal: AbortSignal
) => Promise<AiContentReportResult> {
  const verbs = useNativeVerbs()
  return useCallback(
    async (input, signal) => {
      const report = pegolottiAiReportSchema.safeParse({
        description: input.description,
        ...(input.includeExcerpt ? { excerpt: input.excerpt } : {})
      })
      if (!report.success) {
        return { ok: false, reason: 'invalid' }
      }
      if (!verbs.canSubmitAiReport) {
        return { ok: false, reason: 'unavailable' }
      }
      if (signal.aborted) {
        return { ok: false, reason: 'unconfirmed' }
      }
      try {
        const result = await verbs.submitAiReport(report.data)
        return signal.aborted ? { ok: false, reason: 'unconfirmed' } : result
      } catch {
        return { ok: false, reason: 'unconfirmed' }
      }
    },
    [verbs]
  )
}
