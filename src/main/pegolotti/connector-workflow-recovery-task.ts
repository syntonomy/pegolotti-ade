import type { DispatchContextRow } from '../runtime/orchestration/db/orchestration-records'
import { currentRunCoordinatorOrcaSessionId } from '../runtime/orchestration/db/runs/run-coordinator-orca-session'
import { readPegolottiConnectorTaskRequest } from './connector-onboarding'
import { isPegolottiConnectorRequestCancelled } from './connector-request-cancellation'
import {
  connectorRequestActions,
  retryPegolottiConnectorRequest
} from './connector-request-lifecycle'
import { easyCmdActivationKey } from './connector-easycmd-activation'
import { updateConnectorWorkerDiscovery } from './connector-worker-discovery'
import { mutateConnectorWorkflow, saveConnectorWorkflowDraft } from './connector-workflow-authoring'
import { connectorWorkflowDigest, connectorWorkflowStep } from './connector-workflow-plan'
import {
  connectorRecoveryDecision,
  connectorRecoveryWaitCode,
  connectorRecoveryInstructions,
  connectorRecoverySignature,
  reserveConnectorRecovery
} from './connector-workflow-recovery-policy'
import type { ConnectorRecoveryWorker } from './connector-workflow-recovery-worker'
import type { PegolottiMaintenanceCoordinator } from './incident-orchestration'
import type {
  ConnectorWorkflowRecoveryPorts,
  ConnectorWorkflowRecoveryOutcome
} from './connector-workflow-recovery-contract'
import {
  refreshConnectorRecoveryOwner,
  refreshRetriedConnectorOwner
} from './connector-workflow-recovery-handoff'
import { recordConnectorRecoveryWorking } from './connector-workflow-recovery-status'
import { rejectConnectorWorkflowActivation } from './connector-workflow-invalidation'
import { recoverConnectorCartBaseline } from './connector-cart-workflow-recovery'

export async function recoverConnectorWorkflowTask(
  ports: ConnectorWorkflowRecoveryPorts & {
    coordinator: PegolottiMaintenanceCoordinator
    taskId: string
    origin: string
    observe: (
      dispatch: DispatchContextRow,
      assertCurrent: () => void
    ) => Promise<ConnectorRecoveryWorker>
    resume?: typeof updateConnectorWorkerDiscovery
    now?: () => number
    manual?: true
  }
): Promise<ConnectorWorkflowRecoveryOutcome> {
  const { runtime, coordinator, taskId, origin } = ports
  const db = runtime.getOrchestrationDb()
  const current = () => {
    const task = db.getTask(taskId, coordinator.runId)
    const request = readPegolottiConnectorTaskRequest(runtime, taskId)
    const run = db.getRun(coordinator.runId)
    return Boolean(
      ports.current() &&
      coordinator.connectorMode === 'native' &&
      task &&
      !isPegolottiConnectorRequestCancelled(task) &&
      request?.origin === origin &&
      !request.repair?.diagnosis &&
      request.runId === coordinator.runId &&
      run &&
      currentRunCoordinatorOrcaSessionId(run) === coordinator.sessionId
    )
  }
  const assertCurrent = () => {
    if (!current()) {
      throw new Error('connector-workflow-recovery-changed')
    }
  }
  if (!current()) {
    return 'unavailable'
  }
  const dispatch = db.getDispatchContext(taskId)
  if (
    !dispatch ||
    dispatch.run_id !== coordinator.runId ||
    dispatch.creator_orca_session_id !== coordinator.sessionId ||
    dispatch.creator_dispatch_id ||
    db.getFederatedDispatch(dispatch.id)
  ) {
    return 'unavailable'
  }
  const assertAttempt = () => {
    assertCurrent()
    if (db.getDispatchContext(taskId)?.id !== dispatch.id) {
      throw new Error('connector-workflow-recovery-attempt-changed')
    }
  }
  const receipt =
    (await ports.readReceipt(dispatch.id)) ??
    (await ports.readReceipt(easyCmdActivationKey(taskId)))
  assertAttempt()
  if (receipt?.status === 'activated') {
    await ports.afterActivatedImport?.(receipt.supplierId)
    return 'unavailable'
  }
  const actions = connectorRequestActions(runtime, db.getTask(taskId)!, dispatch, receipt)
  if (actions.activationPending) {
    return 'busy'
  }
  const worker = await ports.observe(dispatch, assertAttempt)
  assertAttempt()
  const assertWorker = () => {
    assertAttempt()
    if (worker.current && !worker.current()) {
      throw new Error('connector-workflow-worker-changed')
    }
  }
  const workerCurrent = () => {
    assertWorker()
    return true
  }
  let record = await ports.store.readWorkflow(taskId, origin)
  assertWorker()
  if (worker.state === 'working') {
    if (
      worker.owner &&
      (await recordConnectorRecoveryWorking(
        { store: ports.store, taskId, origin, owner: worker.owner, current: workerCurrent },
        () => db.awaitsAnswerToLatestQuestion(dispatch.id)
      ))
    ) {
      ports.publish()
    }
    return 'busy'
  }
  if (!worker.owner || (worker.state === 'settled' && !actions.canRetry)) {
    return worker.owner ? 'unavailable' : 'waiting-user'
  }
  const context = {
    store: ports.store,
    taskId,
    origin,
    owner: worker.owner,
    current: workerCurrent
  }
  if (!record?.draft && worker.state === 'settled' && worker.legacyDraft) {
    const draft = await worker.legacyDraft()
    assertWorker()
    if (draft) {
      record = await saveConnectorWorkflowDraft({
        ...context,
        blob: draft.manifest,
        tests: draft.tests
      })
      if (draft.failure) {
        const failure = draft.failure
        record = await mutateConnectorWorkflow(context, (value) => {
          Object.assign(connectorWorkflowStep(value, failure.phase), {
            state: 'needs-fix',
            blockedBy: [],
            diagnosticCode: failure.code
          })
        })
      }
    }
  }
  const ownerChanged =
    record?.owner.dispatchId !== context.owner.dispatchId ||
    record?.owner.sessionId !== context.owner.sessionId ||
    record?.owner.fence !== context.owner.fence
  if ((worker.state === 'idle' || worker.state === 'settled') && ownerChanged) {
    record = await mutateConnectorWorkflow(context, () => {})
  }
  record ??= await mutateConnectorWorkflow(context, () => {})
  if (receipt?.status === 'rejected' && rejectConnectorWorkflowActivation(record, receipt)) {
    record = await mutateConnectorWorkflow(context, (value) => {
      rejectConnectorWorkflowActivation(value, receipt)
    })
  }
  if (record.steps.every((step) => ['verified', 'unsupported'].includes(step.state))) {
    return 'unavailable'
  }
  if (await recoverConnectorCartBaseline(ports.profileId, context)) {
    record = (await ports.store.readWorkflow(taskId, origin)) ?? record
    ports.publish()
  }
  const evidence = {
    ...worker,
    key: connectorWorkflowDigest({
      worker: worker.key,
      failure: connectorRecoverySignature(record)
    })
  }
  const now = ports.now?.() ?? Date.now()
  const decision = connectorRecoveryDecision(record, evidence, now, ports.manual)
  const pause = async (state: 'blocked' | 'waiting-user', code: string) => {
    if (record?.recovery?.state === state && record.recovery.code === code) {
      return
    }
    record = await mutateConnectorWorkflow(context, (value) => {
      value.recovery = {
        attempts: value.recovery?.attempts ?? 0,
        limit: 8,
        signature: evidence.key,
        signatures: value.recovery?.signatures ?? [],
        nextAt: now,
        state,
        code
      }
    })
    ports.publish()
  }
  if (decision === 'wait') {
    return 'busy'
  }
  if (decision === 'waiting-user' || decision === 'blocked') {
    await pause(
      decision,
      decision === 'blocked'
        ? 'recovery-engine-check-required'
        : connectorRecoveryWaitCode(record, worker)
    )
    return decision
  }
  const prepared = await ports.prepare(taskId, assertAttempt)
  assertAttempt()
  if (prepared.state !== 'ready') {
    await pause(
      'waiting-user',
      prepared.code && /^[a-z][a-z0-9._-]{0,95}$/.test(prepared.code)
        ? prepared.code
        : prepared.state === 'unknown'
          ? 'portal-authority-unverified'
          : 'portal-user-action-required'
    )
    return 'waiting-user'
  }
  const unchangedWorker = async () => {
    const observed = await ports.observe(dispatch, assertAttempt)
    assertAttempt()
    return (
      observed.state === worker.state &&
      observed.key === worker.key &&
      observed.owner?.sessionId === worker.owner?.sessionId &&
      observed.owner?.fence === worker.owner?.fence &&
      !db.awaitsAnswerToLatestQuestion(dispatch.id)
    )
  }
  if (!(await unchangedWorker())) {
    return 'busy'
  }
  const signature = connectorRecoverySignature(record)
  record = await mutateConnectorWorkflow(context, (value) => {
    if (connectorRecoverySignature(value) !== signature) {
      throw new Error('connector-workflow-recovery-draft-changed')
    }
    reserveConnectorRecovery(value, evidence, now, ports.manual)
  })
  ports.publish()
  if (!(await unchangedWorker())) {
    return 'busy'
  }
  const instructions = connectorRecoveryInstructions(record, receipt)
  if (worker.state === 'idle') {
    await (ports.resume ?? updateConnectorWorkerDiscovery)(
      runtime,
      coordinator,
      db.getTask(taskId)!,
      dispatch.id,
      assertWorker,
      instructions,
      'workflow',
      ports.manual ? `${evidence.key}:manual:${record.revision}` : evidence.key,
      () => refreshConnectorRecoveryOwner(context, dispatch, ports.observe, assertAttempt, true)
    )
    ports.publish()
    return 'resumed'
  }
  assertWorker()
  const latest = db.getTask(taskId, coordinator.runId)!
  if (
    !latest.spec.includes(instructions) &&
    !db.updateTaskSpec(taskId, `${latest.spec}\n\n${instructions}`, {
      runId: coordinator.runId,
      spec: latest.spec
    })
  ) {
    throw new Error('connector-workflow-recovery-spec-changed')
  }
  await retryPegolottiConnectorRequest({
    runtime,
    profileId: ports.profileId,
    coordinator,
    receipt,
    target: {
      profileId: ports.profileId,
      runId: coordinator.runId,
      taskId,
      dispatchId: dispatch.id
    },
    assertCurrent,
    prepare: async () => assertWorker(),
    start: (target, previousId, guard) => ports.start(coordinator, target, previousId, guard)
  })
  assertCurrent()
  await refreshRetriedConnectorOwner(context, ports.observe, db, dispatch.id, assertCurrent)
  ports.publish()
  return 'resumed'
}
