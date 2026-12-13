import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import {
  CONNECTOR_RECOVERY_BUDGET_REFRESH_MS,
  type ConnectorWorkflowSummary,
  connectorWorkflowPhases,
  connectorWorkflowWaitsForCoordinator,
  connectorWorkflowNeedsAppCorrection,
  connectorWorkflowHasNativeCartRecovery
} from '../../../../shared/pegolotti-connector-workflow'
import {
  ConnectorWorkflowStatus,
  PegolottiConnectorWorkflowStep
} from './PegolottiConnectorWorkflowStep'
import {
  connectorWorkflowCopy,
  connectorWorkflowDiagnostic
} from './pegolotti-connector-workflow-copy'

export function PegolottiConnectorWorkflow({
  workflow,
  hasPreviousProgress = false
}: {
  workflow?: ConnectorWorkflowSummary
  hasPreviousProgress?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const copy = connectorWorkflowCopy(t)
  const title = t('pegolotti.connectorWorkflow.title', 'Connector creation')
  if (!workflow) {
    return (
      <section className="space-y-2 rounded-md border border-border p-3" aria-label={title}>
        <h3 className="text-sm font-semibold">{title}</h3>
        <p className="text-sm text-muted-foreground">
          {hasPreviousProgress
            ? t(
                'pegolotti.connectorWorkflow.legacy',
                'The previous progress is retained. Resume the workflow to record its next steps and checks.'
              )
            : t(
                'pegolotti.connectorWorkflow.notRecorded',
                'The agent has not recorded the workflow steps yet.'
              )}
        </p>
      </section>
    )
  }
  const steps = connectorWorkflowPhases.flatMap((phase) =>
    workflow.steps.filter((step) => step.phase === phase)
  )
  const recovery = workflow.recovery
  const coordinatorWait = connectorWorkflowWaitsForCoordinator(workflow)
  const nativeCartRecovery = connectorWorkflowHasNativeCartRecovery(workflow)
  const pending =
    steps.find((step) => step.state === 'running') ??
    steps.find((step) => step.state === 'needs-fix' || step.state === 'waiting-user') ??
    steps.find((step) => step.state === 'ready') ??
    steps.find((step) => step.state === 'locked') ??
    steps.at(-1)
  const current =
    pending &&
    recovery?.state === 'waiting-user' &&
    !coordinatorWait &&
    pending.state !== 'verified'
      ? { ...pending, state: 'waiting-user' as const, diagnosticCode: recovery.code }
      : pending
  const format = (timestamp: number) => {
    const date = new Date(timestamp)
    return Number.isFinite(date.getTime())
      ? {
          iso: date.toISOString(),
          label: new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' }).format(
            date
          )
        }
      : undefined
  }
  const updated = format(workflow.updatedAt)
  const next =
    recovery?.state === 'scheduled' && recovery.nextAt > 0
      ? format(recovery.nextAt)
      : recovery?.state === 'blocked' && recovery.code === 'recovery-engine-check-required'
        ? format(recovery.nextAt + CONNECTOR_RECOVERY_BUDGET_REFRESH_MS)
        : undefined
  return (
    <section className="min-w-0 space-y-3" aria-label={title}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {updated && (
          <time dateTime={updated.iso} className="text-xs text-muted-foreground">
            {updated.label}
          </time>
        )}
      </div>
      {current && (
        <div className="space-y-2 rounded-md border border-border p-3" role="status">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <p className="min-w-0 text-sm font-semibold wrap-anywhere">
              {t('pegolotti.connectorWorkflow.current', 'Current step: {{step}}', {
                step: copy.titles[current.phase]
              })}
            </p>
            <ConnectorWorkflowStatus
              state={current.state}
              proposed={current.phase === 'construire' && workflow.hasDraft}
              automaticRecoveryPending={
                nativeCartRecovery && current.diagnosticCode === 'cart-restoration-unverified'
              }
            />
          </div>
          <p className="text-sm text-muted-foreground">
            {connectorWorkflowDiagnostic(current.diagnosticCode, t) ??
              copy.descriptions[current.phase]}
          </p>
          {current.blockedBy.length > 0 && (
            <p className="text-sm">
              {t('pegolotti.connectorWorkflow.blockedBy', 'Waiting for: {{phases}}', {
                phases: current.blockedBy.map((phase) => copy.titles[phase]).join(' · ')
              })}
            </p>
          )}
          {workflow.hasDraft && (
            <p className="text-xs text-muted-foreground">
              {t('pegolotti.connectorWorkflow.saved', 'The prepared work is saved.')}
            </p>
          )}
        </div>
      )}
      {recovery && (
        <div className="space-y-1 rounded-md border border-border p-3" role="status">
          <p className="text-sm font-medium">
            {nativeCartRecovery
              ? copy.recovery.scheduled
              : connectorWorkflowNeedsAppCorrection(workflow)
                ? t('pegolotti.connectorWorkflow.appCorrection', 'Pegolotti needs a fix')
                : coordinatorWait
                  ? t(
                      'pegolotti.connectorWorkflow.waitingCoordinator',
                      'Waiting for the coordinator'
                    )
                  : copy.recovery[recovery.state]}
          </p>
          <p className="text-xs text-muted-foreground">
            {recovery.limit !== undefined
              ? t(
                  'pegolotti.connectorWorkflow.attemptBudget',
                  'Recovery attempts: {{attempts}} / {{limit}}',
                  { attempts: recovery.attempts, limit: recovery.limit }
                )
              : t('pegolotti.connectorWorkflow.attempts', 'Recovery attempts: {{attempts}}', {
                  attempts: recovery.attempts
                })}
          </p>
          {next && (
            <p className="text-xs text-muted-foreground">
              {t('pegolotti.connectorWorkflow.nextAttempt', 'Next attempt: {{date}}', {
                date: next.label
              })}
            </p>
          )}
          {recovery.code && (
            <p className="text-sm">{connectorWorkflowDiagnostic(recovery.code, t)}</p>
          )}
          {workflow.pendingQuestion && (
            <p className="text-sm wrap-anywhere">
              {t('pegolotti.connectorWorkflow.pendingQuestion', 'Agent question: {{question}}', {
                question: workflow.pendingQuestion.text
              })}
            </p>
          )}
        </div>
      )}
      <ol className="space-y-2">
        {steps.map((step, index) => (
          <PegolottiConnectorWorkflowStep
            key={`${workflow.dispatchId}:${step.phase}:${step.phase === current?.phase}`}
            step={step.phase === current?.phase ? current : step}
            index={index}
            workflow={workflow}
            current={step.phase === current?.phase}
          />
        ))}
      </ol>
    </section>
  )
}
