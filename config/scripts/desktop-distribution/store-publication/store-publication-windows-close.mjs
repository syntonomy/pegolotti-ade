import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { appendFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { awaitPublicationCapturePhase } from './store-publication-capture-phases.mjs'

export function observesPublicationWindowsClose(spec, owner) {
  return (
    process.platform === 'win32' &&
    process.env.GITHUB_ACTIONS === 'true' &&
    spec.runtimeKind === 'compiled-store-preview' &&
    spec.channel === 'microsoft-store' &&
    spec.fictitiousData === true &&
    owner.kind === 'pegolotti-store-publication' &&
    owner.fictitiousData === true &&
    owner.channel === spec.channel &&
    owner.sourceCommit === spec.sourceCommit
  )
}

export async function observePublicationWindowsClose(application, spec, owner, launch) {
  assert(observesPublicationWindowsClose(spec, owner))
  const child = application.process()
  const nonce = randomUUID()
  const prefix = `PEGOLOTTI_PUBLICATION_LIFECYCLE:${nonce}:`
  const journalPath = join(spec.outputDirectory, `windows-close-${launch}-${nonce}.jsonl`)
  const diagnostics = {
    nonce,
    launch,
    journalPath,
    pidLiveness: 'not-measured',
    events: [],
    droppedEvents: 0
  }
  await writeFile(journalPath, '', { flag: 'wx', mode: 0o600 })
  let writing = Promise.resolve()
  const record = (event) => {
    if (diagnostics.events.length === 64) {
      diagnostics.droppedEvents += 1
      return
    }
    const observed = { observedAt: new Date().toISOString(), ...event }
    diagnostics.events.push(observed)
    const line = JSON.stringify({
      event: 'pegolotti-store-windows-close',
      nonce,
      launch,
      ...observed
    })
    console.log(line)
    writing = writing
      .then(() => appendFile(journalPath, `${line}\n`, { mode: 0o600 }))
      .catch(() => {
        diagnostics.journalWriteFailed = true
      })
  }
  const readMarker = (line) => {
    if (!line.startsWith(prefix)) {
      return
    }
    let value
    try {
      value = JSON.parse(line.slice(prefix.length))
    } catch {
      return
    }
    if (
      !['before-quit', 'will-quit', 'quit', 'process-exit'].includes(value.event) ||
      value.pid !== diagnostics.mainPid ||
      typeof value.defaultPrevented !== 'boolean'
    ) {
      return
    }
    record({
      kind: value.event === 'process-exit' ? 'main-js-exit' : 'electron-lifecycle',
      lifecycleEvent: value.event,
      mainPid: value.pid,
      defaultPrevented: value.defaultPrevented,
      exitCode: Number.isInteger(value.exitCode) ? value.exitCode : null
    })
  }
  const releaseStreams = []
  for (const stream of [child.stdout, child.stderr]) {
    if (!stream) {
      continue
    }
    let pending = ''
    let discarding = false
    const read = (bytes) => {
      for (const part of String(bytes).split(/(?<=\n)/)) {
        if (!discarding && pending.length + part.length <= 8192) {
          pending += part
        } else {
          pending = ''
          discarding = true
        }
        if (part.endsWith('\n')) {
          if (!discarding) {
            readMarker(pending.trimEnd())
          }
          pending = ''
          discarding = false
        }
      }
    }
    stream.on('data', read)
    releaseStreams.push(() => stream.off('data', read))
  }
  child.once('exit', (code, signal) =>
    record({ kind: 'launcher-exit', pid: child.pid, exitCode: code, signalCode: signal })
  )
  child.once('close', (code, signal) => {
    record({ kind: 'launcher-close', pid: child.pid, exitCode: code, signalCode: signal })
    for (const release of releaseStreams) {
      release()
    }
  })
  diagnostics.mainPid = await awaitPublicationCapturePhase(
    'windows-close-register-lifecycle',
    () =>
      application.evaluate(({ app }, prefix) => {
        const { writeSync } = process.getBuiltinModule('node:fs')
        const emit = (event, name, exitCode = null) => {
          const line = `${prefix}${JSON.stringify({
            event: name,
            pid: process.pid,
            defaultPrevented: event?.defaultPrevented === true,
            exitCode
          })}\n`
          try {
            writeSync(1, line)
          } catch {
            // A closed diagnostic pipe must not change the application's quit behavior.
          }
        }
        app.on('before-quit', (event) => emit(event, 'before-quit'))
        app.on('will-quit', (event) => emit(event, 'will-quit'))
        app.on('quit', (event, exitCode) => emit(event, 'quit', exitCode))
        process.once('exit', (exitCode) => emit(null, 'process-exit', exitCode))
        return process.pid
      }, prefix),
    4000
  )
  assert(Number.isSafeInteger(diagnostics.mainPid) && diagnostics.mainPid > 0)
  assert(Number.isSafeInteger(child.pid) && child.pid > 0)
  diagnostics.launcherPid = child.pid
  record({
    kind: 'registered',
    mainPid: diagnostics.mainPid,
    launcherPid: child.pid,
    exitCode: child.exitCode,
    signalCode: child.signalCode
  })
  return {
    diagnostics,
    async closed(error) {
      record({
        kind: error ? 'close-failed' : 'close-returned',
        mainPid: diagnostics.mainPid,
        launcherPid: child.pid,
        exitCode: child.exitCode,
        signalCode: child.signalCode
      })
      await writing
    }
  }
}
