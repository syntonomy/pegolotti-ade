import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'

export async function awaitPublicationCapturePhase(name, operation, timeoutMs = 45000) {
  let timeout
  try {
    return await Promise.race([
      Promise.resolve().then(operation),
      new Promise((_, reject) => {
        timeout = setTimeout(
          () => reject(new Error(`Store capture timed out: ${name} (${timeoutMs}ms)`)),
          timeoutMs
        )
      })
    ])
  } finally {
    clearTimeout(timeout)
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
