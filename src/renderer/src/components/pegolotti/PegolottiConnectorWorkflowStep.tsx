import { ChevronRight, LockKeyhole } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { useTranslate } from '@/i18n/use-translate'
import type {
  ConnectorWorkflowState,
  ConnectorWorkflowStep,
  ConnectorWorkflowSummary
} from '../../../../shared/pegolotti-connector-workflow'
import { connectorWorkflowHasNativeCartRecovery } from '../../../../shared/pegolotti-connector-workflow'
import {
  connectorWorkflowCopy,
  connectorWorkflowDiagnostic
} from './pegolotti-connector-workflow-copy'

export function ConnectorWorkflowStatus({
  state,
  proposed = false,
  automaticRecoveryPending = false
}: {
  state: ConnectorWorkflowState
  proposed?: boolean
  automaticRecoveryPending?: boolean
}) {
  const t = useTranslate()
  return (
    <Badge
      variant={
        state === 'verified'
          ? 'success'
          : state === 'needs-fix'
            ? 'destructive'
            : state === 'running' || state === 'waiting-user'
              ? 'warning'
              : state === 'locked' || state === 'unsupported'
                ? 'comingSoon'
                : 'outline'
      }
      className="max-w-full whitespace-normal text-center"
    >
      {automaticRecoveryPending
        ? connectorWorkflowCopy(t).recovery.scheduled
        : proposed && state === 'ready'
          ? t('pegolotti.connectorWorkflow.proposed', 'Proposed')
          : connectorWorkflowCopy(t).states[state]}
    </Badge>
  )
}

export function PegolottiConnectorWorkflowStep({
  step,
  index,
  workflow,
  current
}: {
  step: ConnectorWorkflowStep
  index: number
  workflow: ConnectorWorkflowSummary
  current: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const copy = connectorWorkflowCopy(t)
  const diagnostic = connectorWorkflowDiagnostic(step.diagnosticCode, t)
  const nativeCartRecovery = connectorWorkflowHasNativeCartRecovery(workflow)
  const roles = workflow.roles.flatMap((role) => {
    const phase = role.steps.find((entry) => entry.phase === step.phase)
    return phase ? [{ ...role, phase }] : []
  })
  return (
    <li className="min-w-0 rounded-md border border-border px-3">
      <Collapsible defaultOpen={current}>
        <CollapsibleTrigger variant="row" className="flex-wrap">
          <span className="flex min-w-0 flex-1 items-start gap-2">
            <ChevronRight
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground group-data-[state=open]:rotate-90 motion-reduce:transition-none"
            />
            <span className="min-w-0 wrap-anywhere">
              <span aria-hidden="true">{index + 1}. </span>
              {copy.titles[step.phase]}
            </span>
          </span>
          <ConnectorWorkflowStatus
            state={step.state}
            proposed={step.phase === 'construire' && workflow.hasDraft}
            automaticRecoveryPending={
              nativeCartRecovery && step.diagnosticCode === 'cart-restoration-unverified'
            }
          />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="space-y-3 pb-3">
            <p className="text-sm text-muted-foreground">{copy.descriptions[step.phase]}</p>
            {step.blockedBy.length > 0 && (
              <p className="flex items-start gap-2 text-sm">
                <LockKeyhole aria-hidden="true" className="size-4 shrink-0" />
                <span>
                  {t('pegolotti.connectorWorkflow.blockedBy', 'Waiting for: {{phases}}', {
                    phases: step.blockedBy.map((phase) => copy.titles[phase]).join(' · ')
                  })}
                </span>
              </p>
            )}
            {diagnostic && <p className="text-sm">{diagnostic}</p>}
            {step.proofKind && (
              <p className="text-xs text-muted-foreground">
                {t('pegolotti.connectorWorkflow.proofType', 'Evidence: {{proof}}', {
                  proof: copy.proofs[step.proofKind]
                })}
              </p>
            )}
            {roles.length > 0 && (
              <ul className="space-y-2">
                {roles.map((role) => (
                  <li key={role.role} className="space-y-1 rounded-md border border-border p-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <span className="min-w-0 text-sm font-medium wrap-anywhere">
                        {copy.roles[role.role]}
                      </span>
                      <ConnectorWorkflowStatus
                        state={role.phase.state}
                        proposed={step.phase === 'construire' && role.implementation === 'program'}
                        automaticRecoveryPending={
                          nativeCartRecovery &&
                          role.phase.diagnosticCode === 'cart-restoration-unverified'
                        }
                      />
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {copy.implementations[role.implementation]}
                    </p>
                    {role.phase.blockedBy.length > 0 && (
                      <p className="text-xs text-muted-foreground">
                        {t('pegolotti.connectorWorkflow.blockedBy', 'Waiting for: {{phases}}', {
                          phases: role.phase.blockedBy
                            .map((phase) => copy.titles[phase])
                            .join(' · ')
                        })}
                      </p>
                    )}
                    {role.phase.proofKind && (
                      <p className="text-xs text-muted-foreground">
                        {copy.proofs[role.phase.proofKind]}
                      </p>
                    )}
                    {role.phase.diagnosticCode && (
                      <p className="text-sm">
                        {connectorWorkflowDiagnostic(role.phase.diagnosticCode, t)}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {(step.state === 'needs-fix' || step.state === 'waiting-user') && !step.proofKind && (
              <p className="text-xs text-muted-foreground">
                {t(
                  'pegolotti.connectorWorkflow.proofMissing',
                  'The required checks for completing this step are still incomplete.'
                )}
              </p>
            )}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </li>
  )
}
