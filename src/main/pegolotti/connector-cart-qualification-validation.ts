import { pegolottiConnectorManifestSchema } from '../../shared/pegolotti-connector-manifest'
import type {
  ConnectorWorkflowOwner,
  ConnectorWorkflowRecord
} from '../../shared/pegolotti-connector-workflow'
import { connectorCartQualificationIssue } from './connector-cart-qualification'
import { readConnectorWorkflowSummary } from './connector-workflow-plan'

export function connectorCartQualificationFailure(
  record: ConnectorWorkflowRecord,
  blob: string,
  owner: ConnectorWorkflowOwner
) {
  if (record.steps.some((step) => step.diagnosticCode === 'cart-restoration-unverified')) {
    return {
      success: false as const,
      report: {
        status: 'waiting-user',
        code: 'cart-restoration-unverified',
        blockedBy: ['recette-portail'],
        workflow: readConnectorWorkflowSummary(record)
      }
    }
  }
  if (!record.cartQualificationRequired) {
    return undefined
  }
  let value: unknown
  try {
    value = JSON.parse(blob)
  } catch {
    return undefined
  }
  const parsed = pegolottiConnectorManifestSchema.safeParse(value)
  if (!parsed.success) {
    return undefined
  }
  const issue = connectorCartQualificationIssue(record, parsed.data, owner)
  return issue
    ? {
        success: false as const,
        report: {
          status: 'waiting',
          code: issue.code,
          failurePhase: 'decouvrir' as const,
          blockedBy: ['decouvrir'],
          issues: [issue],
          workflow: readConnectorWorkflowSummary(record)
        }
      }
    : undefined
}
