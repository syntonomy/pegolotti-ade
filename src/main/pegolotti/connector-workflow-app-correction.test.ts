import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  CONNECTOR_PROGRAM_AUTHORING_EXAMPLE,
  CONNECTOR_PROGRAM_TEST_EXAMPLE
} from './connector-program-authoring'
import { connectorProgramTestSchema } from './connector-program-recipe'
import { recoverConnectorWorkflowTask } from './connector-workflow-recovery-task'
import { recoveryFixture } from './connector-workflow-recovery.test-fixture'
import { readConnectorWorkerBlock } from './connector-worker-block'

const now = 1_800_000_000_000
const hour = 60 * 60_000
beforeEach(() => {
  vi.useFakeTimers({ now, toFake: ['Date'] })
})
afterEach(() => vi.useRealTimers())

const origin = 'https://grossiste.example.com'
const tests = [connectorProgramTestSchema.parse(CONNECTOR_PROGRAM_TEST_EXAMPLE)]

type Fixture = Awaited<ReturnType<typeof recoveryFixture>>

async function recoverAt(fixture: Fixture, at: number, manual?: true) {
  const { task, coordinator, started, ports } = fixture
  return recoverConnectorWorkflowTask({
    ...ports,
    coordinator,
    taskId: task.id,
    origin,
    now: () => at,
    ...(manual && { manual }),
    observe: async (dispatch) =>
      dispatch.id === started.dispatch.id
        ? {
            state: 'settled',
            key: 'engine-limit',
            owner: { dispatchId: dispatch.id, sessionId: 'old-worker', fence: 7 },
            legacyDraft: async () => ({
              manifest: JSON.stringify(CONNECTOR_PROGRAM_AUTHORING_EXAMPLE),
              tests,
              failure: { phase: 'recette-portail', code: 'catalogue-timeout' }
            })
          }
        : {
            state: 'working',
            key: 'owner-retry',
            owner: { dispatchId: dispatch.id, sessionId: 'new-worker', fence: 8 }
          }
  })
}

async function expectStoppedUntilOwnerRetry(fixture: Fixture) {
  const { db, task, started, store } = fixture
  expect(await recoverAt(fixture, now)).toBe('blocked')
  expect(store.readWorkflow(task.id, origin)?.recovery).toMatchObject({
    state: 'blocked',
    code: 'app-correction-required',
    attempts: 0
  })
  expect(await recoverAt(fixture, now + 25 * hour)).toBe('blocked')
  expect(db.getDispatchContext(task.id)?.id).toBe(started.dispatch.id)
  expect(await recoverAt(fixture, now + 26 * hour, true)).toBe('resumed')
  expect(db.getDispatchContext(task.id)?.id).not.toBe(started.dispatch.id)
}

it('stops retrying once the coordinator answers that the app needs a fix', async () => {
  const fixture = await recoveryFixture()
  try {
    const { db, coordinator, started } = fixture
    const { question } = db.createQuestion({
      runId: coordinator.runId,
      dispatchId: started.dispatch.id,
      askerHandle: 'worker',
      question: 'Le moteur ne lit pas les pages en parallèle. Que faire ?'
    })
    db.db
      .prepare(
        "UPDATE question_threads SET status = 'answered', answer_body = ? WHERE message_id = ?"
      )
      .run(
        'correction de l’app nécessaire : lecture parallèle absente du moteur.',
        question.message_id
      )
    await expectStoppedUntilOwnerRetry(fixture)
  } finally {
    await fixture.dispose()
  }
})

it('stops retrying on a worker report blocked on a missing engine capability', async () => {
  const fixture = await recoveryFixture()
  try {
    const { db, coordinator, started } = fixture
    db.db
      .prepare(
        `INSERT INTO messages (id, run_id, from_handle, to_handle, subject, body, type, payload)
         VALUES ('msg_blocked_report', ?, 'worker', ?, 'Connecteur', 'Lecture parallèle absente.', 'worker_done', ?)`
      )
      .run(
        coordinator.runId,
        `run:${coordinator.runId}`,
        JSON.stringify({
          dispatchId: started.dispatch.id,
          outcome: 'failed',
          blockedCode: 'app-correction-required'
        })
      )
    await expectStoppedUntilOwnerRetry(fixture)
  } finally {
    await fixture.dispose()
  }
})

function answerWorker(fixture: Fixture, answer: string) {
  const { db, coordinator, started } = fixture
  const { question } = db.createQuestion({
    runId: coordinator.runId,
    dispatchId: started.dispatch.id,
    askerHandle: 'worker',
    question: 'Le moteur ne lit pas les pages en parallèle. Que faire ?'
  })
  db.db
    .prepare(
      "UPDATE question_threads SET status = 'answered', answer_body = ? WHERE message_id = ?"
    )
    .run(answer, question.message_id)
}

it('reads an app correction answer whatever its apostrophe, but not one that denies it', async () => {
  const fixture = await recoveryFixture()
  try {
    const { db, started } = fixture
    answerWorker(fixture, "Ce n'est pas une correction de l'app nécessaire, réessaie.")
    expect(readConnectorWorkerBlock(db, started.dispatch.id)).toBeUndefined()
    answerWorker(fixture, "« Correction de l'app nécessaire » : lecture parallèle absente.")
    expect(readConnectorWorkerBlock(db, started.dispatch.id)).toBe('app-correction-required')
  } finally {
    await fixture.dispose()
  }
})

it('does not hold a resumed attempt on the app correction answered before the owner retried', async () => {
  const fixture = await recoveryFixture()
  try {
    const { db, task, coordinator, started, ports } = fixture
    answerWorker(fixture, 'correction de l’app nécessaire : lecture parallèle absente du moteur.')
    const recover = (at: number, key: string, manual?: true) =>
      recoverConnectorWorkflowTask({
        ...ports,
        coordinator,
        taskId: task.id,
        origin,
        now: () => at,
        ...(manual && { manual }),
        observe: async (dispatch) => ({
          state: 'idle',
          key,
          owner: { dispatchId: dispatch.id, sessionId: 'worker', fence: 7 },
          legacyDraft: async () => ({
            manifest: JSON.stringify(CONNECTOR_PROGRAM_AUTHORING_EXAMPLE),
            tests,
            failure: { phase: 'recette-portail', code: 'catalogue-timeout' }
          })
        }),
        resume: async (_runtime, _coordinator, _task, dispatchId) => {
          db.insertMessage({
            from: `run:${coordinator.runId}`,
            to: `dispatch:${dispatchId}`,
            subject: 'Poursuivre la création du connecteur',
            body: 'Reprends le workflow.',
            type: 'status',
            runId: coordinator.runId
          })
        }
      })
    expect(await recover(now, 'first-stop')).toBe('blocked')
    expect(await recover(now + hour, 'first-stop', true)).toBe('resumed')
    expect(await recover(now + 2 * hour, 'later-stop')).toBe('resumed')
    expect(db.getDispatchContext(task.id)?.id).toBe(started.dispatch.id)
  } finally {
    await fixture.dispose()
  }
})
