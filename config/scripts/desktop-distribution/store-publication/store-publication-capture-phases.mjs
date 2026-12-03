import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'

const captureTimeout = (name, timeoutMs) =>
  new Error(`Store capture timed out: ${name} (${timeoutMs}ms)`)

export async function awaitPublicationCapturePhase(name, operation, timeoutMs = 45000) {
  let timeout
  try {
    return await Promise.race([
      Promise.resolve().then(operation),
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(captureTimeout(name, timeoutMs)), timeoutMs)
      })
    ])
  } finally {
    clearTimeout(timeout)
  }
}

export async function awaitPublicationCaptureCondition(name, read, isReady, timeoutMs = 45000) {
  const stop = new AbortController()
  const deadline = performance.now() + timeoutMs
  const assertCurrent = () => {
    if (stop.signal.aborted || performance.now() >= deadline) {
      throw captureTimeout(name, timeoutMs)
    }
  }
  try {
    return await awaitPublicationCapturePhase(
      name,
      async () => {
        while (true) {
          assertCurrent()
          const value = await read()
          assertCurrent()
          if (isReady(value) === true) {
            return value
          }
          await wait(Math.min(500, Math.max(1, deadline - performance.now())), undefined, {
            signal: stop.signal
          })
        }
      },
      timeoutMs
    )
  } finally {
    stop.abort()
  }
}

export function createPublicationCapturePhases(report, reportPath) {
  report.phases = []
  const persist = () =>
    writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
  return {
    persist,
    async run(name, operation, { timeoutMs = 45000, locale, launch } = {}) {
      const phase = {
        name,
        locale,
        launch,
        timeoutMs,
        startedAt: new Date().toISOString(),
        status: 'pending'
      }
      report.phases.push(phase)
      report.lastPhase = phase
      console.log(JSON.stringify({ event: 'pegolotti-store-capture-phase', ...phase }))
      await persist()
      try {
        const result = await awaitPublicationCapturePhase(name, operation, timeoutMs)
        phase.status = 'complete'
        phase.completedAt = new Date().toISOString()
        await persist()
        return result
      } catch (error) {
        phase.status = 'failed'
        phase.error = error instanceof Error ? error.message : String(error)
        phase.completedAt = new Date().toISOString()
        console.error(JSON.stringify({ event: 'pegolotti-store-capture-phase', ...phase }))
        await persist()
        throw error
      }
    }
  }
}

export async function closePublicationApplication(application) {
  const child = application.process()
  try {
    await awaitPublicationCapturePhase('application-close', () => application.close(), 60000)
  } catch (error) {
    if (
      !(error instanceof Error) ||
      !/^(?:electronApplication\.(?:evaluate|close): )?Resulting promise was garbage collected\.$/.test(
        error.message
      ) ||
      child.exitCode !== 0 ||
      child.signalCode !== null
    ) {
      throw error
    }
  }
  assert.equal(child.exitCode, 0, 'The publication application did not exit normally')
  assert.equal(child.signalCode, null, 'The publication application exited on a signal')
}
