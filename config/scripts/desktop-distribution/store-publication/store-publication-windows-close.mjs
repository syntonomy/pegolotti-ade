import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { appendFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import {
  awaitPublicationCaptureCondition,
  awaitPublicationCapturePhase
} from './store-publication-capture-phases.mjs'

function ownedWindowsPublicationDebugConnections(application, child) {
  const require = createRequire(import.meta.url)
  const { version } = require('playwright-core/package.json')
  assert.equal(
    version,
    '1.64.1',
    'The Windows CDP cleanup requires its reviewed Playwright version'
  )
  const client = application._connection
  assert.equal(
    typeof client?.toImpl,
    'function',
    'The local Playwright implementation is unavailable'
  )
  const implementation = client.toImpl(application)
  assert.equal(typeof implementation?.process, 'function')
  assert.equal(typeof implementation.context, 'function')
  assert(implementation.process() === child, 'The CDP implementation belongs to another launcher')
  assert(
    implementation.context() === client.toImpl(application.context()),
    'The CDP context belongs to another application'
  )
  const node = implementation._nodeConnection
  const browser = implementation.context()._browser._connection
  assert(node && browser && node !== browser && node !== client && browser !== client)
  assert(node._transport !== browser._transport)
  const connections = [
    { name: 'node', connection: node },
    { name: 'browser', connection: browser }
  ]
  for (const { connection } of connections) {
    assert.equal(typeof connection.close, 'function')
    assert.equal(typeof connection._closed, 'boolean')
    assert.equal(typeof connection._transport?.close, 'function')
  }
  const chrome = connections.find(({ name }) => name === 'browser')
  chrome.transport = browser._transport
  chrome.socket = browser._transport._ws
  assert(chrome.socket && chrome.socket !== node._transport._ws)
  assert.equal(typeof chrome.socket.terminate, 'function')
  return { version, connections }
}

function hasNormalWindowsCloseProof(child, diagnostics) {
  if (
    diagnostics.droppedEvents > 0 ||
    diagnostics.journalWriteFailed ||
    child.exitCode !== 0 ||
    child.signalCode !== null
  ) {
    return false
  }
  const last = (name) => diagnostics.events.findLastIndex((event) => event.lifecycleEvent === name)
  const before = last('before-quit')
  const will = last('will-quit')
  const quit = last('quit')
  const jsExit = last('process-exit')
  return (
    before !== -1 &&
    will > before &&
    quit > will &&
    jsExit > will &&
    diagnostics.events[before].defaultPrevented === false &&
    diagnostics.events[will].defaultPrevented === false &&
    diagnostics.events[quit].defaultPrevented === false &&
    diagnostics.events[quit].exitCode === 0 &&
    diagnostics.events[jsExit].exitCode === 0
  )
}

function readMainPidPresence(pid) {
  try {
    process.kill(pid, 0)
    return 'present'
  } catch (error) {
    return error?.code === 'ESRCH' ? 'absent' : 'unknown'
  }
}

function createWindowsCloseStreamRelease(
  child,
  diagnostics,
  record,
  flush,
  launcherClose,
  connections
) {
  const stopped = new AbortController()
  const failed = Promise.withResolvers()
  let watching = false
  let attempted = false
  let originalClose
  let recoveryResult
  const isCurrent = () =>
    !stopped.signal.aborted && watching && hasNormalWindowsCloseProof(child, diagnostics)
  const awaitDebugClose = (name) =>
    awaitPublicationCaptureCondition(
      name,
      () => {
        stopped.signal.throwIfAborted()
        return connections.map(({ connection }) => connection._closed)
      },
      (states) => states.every((closed) => closed === true),
      1500
    )
  const release = async () => {
    const deadline = performance.now() + 1000
    let absent = false
    while (performance.now() < deadline && isCurrent()) {
      const state = readMainPidPresence(diagnostics.mainPid)
      diagnostics.pidLiveness = state
      record({ kind: 'main-pid-probe', mainPid: diagnostics.mainPid, state, signal: 0 })
      if (state === 'unknown') {
        return
      }
      if (state === 'absent' && absent) {
        await awaitPublicationCapturePhase('windows-close-proof-journal', flush, 1000)
        if (!isCurrent()) {
          return
        }
        const confirmed = readMainPidPresence(diagnostics.mainPid)
        diagnostics.pidLiveness = confirmed
        record({ kind: 'main-pid-corroborated', mainPid: diagnostics.mainPid, state: confirmed })
        if (confirmed !== 'absent') {
          return
        }
        const streams = child.stdio.flatMap((stream, fd) =>
          stream && !stream.destroyed && typeof stream.destroy === 'function'
            ? [{ stream, fd }]
            : []
        )
        record({ kind: 'parent-stream-release-proof', fds: streams.map(({ fd }) => fd) })
        await awaitPublicationCapturePhase('windows-close-release-journal', flush, 1000)
        if (!isCurrent()) {
          return
        }
        for (const { stream, fd } of streams) {
          if (!stream.destroyed) {
            stream.destroy()
            record({ kind: 'parent-stream-destroyed', fd })
          }
        }
        const { code, signal } = await awaitPublicationCapturePhase(
          'windows-launcher-close-after-stream-release',
          () => launcherClose,
          1500
        )
        assert.equal(code, 0, 'The released Windows launcher did not close normally')
        assert.equal(signal, null, 'The released Windows launcher closed on a signal')
        if (!isCurrent()) {
          return
        }
        const cdpPresence = readMainPidPresence(diagnostics.mainPid)
        diagnostics.pidLiveness = cdpPresence
        record({
          kind: 'main-pid-before-cdp-close',
          mainPid: diagnostics.mainPid,
          state: cdpPresence
        })
        if (cdpPresence !== 'absent') {
          return
        }
        await awaitPublicationCapturePhase('windows-cdp-close-proof-journal', flush, 1000)
        if (!isCurrent()) {
          return
        }
        for (const { name, connection } of connections) {
          record({ kind: 'owned-cdp-close-requested', name, alreadyClosed: connection._closed })
          connection.close()
        }
        try {
          await awaitDebugClose('windows-owned-cdp-close')
        } catch (error) {
          if (
            !isCurrent() ||
            error?.message !== 'Store capture timed out: windows-owned-cdp-close (1500ms)'
          ) {
            throw error
          }
          record({ kind: 'owned-cdp-graceful-close-expired' })
          if (connections.some(({ connection }) => !connection._closed)) {
            const node = connections.find(({ name }) => name === 'node')
            const chrome = connections.find(({ name }) => name === 'browser')
            if (!node.connection._closed || chrome.connection._closed) {
              throw error
            }
            assert(chrome.connection._transport === chrome.transport)
            assert(chrome.transport._ws === chrome.socket)
            assert.equal(typeof chrome.socket.terminate, 'function')
            const presence = readMainPidPresence(diagnostics.mainPid)
            diagnostics.pidLiveness = presence
            record({
              kind: 'main-pid-before-cdp-terminate',
              mainPid: diagnostics.mainPid,
              state: presence
            })
            if (presence !== 'absent') {
              throw error
            }
            await awaitPublicationCapturePhase('windows-cdp-terminate-proof-journal', flush, 1000)
            if (!isCurrent()) {
              throw error
            }
            const confirmed = readMainPidPresence(diagnostics.mainPid)
            diagnostics.pidLiveness = confirmed
            if (confirmed !== 'absent') {
              record({ kind: 'owned-cdp-terminate-denied', state: confirmed })
              throw error
            }
            chrome.socket.terminate()
            record({ kind: 'owned-browser-cdp-socket-terminated', name: 'browser' })
          }
          await awaitDebugClose('windows-owned-cdp-close-after-terminate')
        }
        record({ kind: 'owned-cdp-closed', names: connections.map(({ name }) => name) })
        await awaitPublicationCapturePhase(
          'windows-original-close-after-cdp',
          () => originalClose,
          5000
        )
        record({ kind: 'original-close-completed-after-cdp' })
        return
      }
      absent = state === 'absent'
      await wait(50, undefined, { signal: stopped.signal })
    }
  }
  return {
    consider() {
      if (attempted || !isCurrent()) {
        return
      }
      attempted = true
      recoveryResult = release()
      void recoveryResult.catch((error) => {
        if (!stopped.signal.aborted) {
          record({ kind: 'parent-stream-release-failed' })
          failed.reject(error)
        }
      })
    },
    async watch(close) {
      watching = true
      originalClose = Promise.resolve().then(close)
      try {
        this.consider()
        const result = await Promise.race([originalClose, failed.promise])
        await recoveryResult
        return result
      } finally {
        watching = false
        stopped.abort()
      }
    }
  }
}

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
  const { version, connections } = ownedWindowsPublicationDebugConnections(application, child)
  const nonce = randomUUID()
  const prefix = `PEGOLOTTI_PUBLICATION_LIFECYCLE:${nonce}:`
  const journalPath = join(spec.outputDirectory, `windows-close-${launch}-${nonce}.jsonl`)
  const diagnostics = {
    nonce,
    launch,
    journalPath,
    playwrightVersion: version,
    pidLiveness: 'not-measured',
    events: [],
    droppedEvents: 0
  }
  await writeFile(journalPath, '', { flag: 'wx', mode: 0o600 })
  let writing = Promise.resolve()
  let recovery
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
    recovery?.consider()
  }
  const launcherClose = Promise.withResolvers()
  recovery = createWindowsCloseStreamRelease(
    child,
    diagnostics,
    record,
    () => writing,
    launcherClose.promise,
    connections
  )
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
    launcherClose.resolve({ code, signal })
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
    watchClose: (close) => recovery.watch(close),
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
