import { z } from 'zod'
import { pegolottiConnectorCartDiagnosticSchema } from '../../shared/pegolotti-connector-cart-diagnostic'
import type { ConnectorWorkflowRecord } from '../../shared/pegolotti-connector-workflow'

const failure = z.object({
  code: z.literal('live-cart-test-failed'),
  diagnostic: pegolottiConnectorCartDiagnosticSchema
})
const completed = z.object({ status: z.literal('validated') })

export function recordConnectorWorkflowCartDiagnostic(
  record: ConnectorWorkflowRecord,
  result: { success: boolean; report: unknown }
): void {
  if (!record.draft) {
    return
  }
  if (result.success) {
    if (completed.safeParse(result.report).success) {
      delete record.draft.diagnostic
    }
    return
  }
  const parsed = failure.safeParse(result.report)
  if (parsed.success) {
    record.draft.diagnostic = parsed.data.diagnostic
  }
}
