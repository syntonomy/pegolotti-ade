const { createHash } = require('node:crypto')
const nativeFs = process.versions.electron ? require('original-fs') : require('node:fs')
const { lstat, readFile, rename, unlink, writeFile } = nativeFs.promises
const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { once } = require('node:events')

class UncertainInstallState extends Error {}

async function digest(path) {
  const entry = await lstat(path)
  if (!entry.isFile()) {
    throw new Error('Missing package')
  }
  const sha = createHash('sha256')
  for await (const data of nativeFs.createReadStream(path)) {
    sha.update(data)
  }
  return sha.digest('hex')
}

async function installSequence(io) {
  if (!(await io.waitForQuit())) {
    await io.write('cancelled')
    return
  }
  const candidate = await io.attempt('candidate')
  if (candidate === 'ready') {
    await io.write('installed')
    return
  }
  await io.write('candidate-failed', candidate)
  const incumbent = await io.attempt('incumbent')
  await io.write(incumbent === 'ready' ? 'restored' : 'rollback-failed', incumbent)
}

async function main(directory) {
  const { runProcess, spawnProcess } = require('@orca/process-host')
  const plan = JSON.parse(await readFile(join(directory, 'plan.json'), 'utf8'))
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.NODE_OPTIONS
  delete env.NODE_REPL_EXTERNAL_MODULE
  const quitDeadline = Date.now() + 120_000
  async function waitForQuit() {
    while (Date.now() < quitDeadline) {
      try {
        process.kill(plan.parentPid, 0)
      } catch (error) {
        return (
          error.code === 'ESRCH' &&
          (await lstat(join(directory, 'commit.json')).then(
            (entry) => entry.isFile(),
            () => false
          ))
        )
      }
      await delay(200)
    }
    return false
  }
  async function write(stage, reason) {
    const file = join(directory, `${stage}.json`)
    await writeFile(`${file}.next`, JSON.stringify({ id: plan.id, reason }), { flag: 'wx' })
    await rename(`${file}.next`, file)
  }
  async function attempt(kind) {
    const installer = join(directory, `${kind}.exe`)
    try {
      if ((await digest(installer)) !== plan[kind].installerSha256) {
        return 'start-failed'
      }
      // NSIS treats /D= as the entire remainder of the command line, including spaces.
      let installerStopped = false
      const installed = await runProcess({
        program: installer,
        args: ['--updated', '/S', `/D=${plan.installDirectory}`],
        windowsVerbatimArguments: true,
        cwd: directory,
        env,
        timeoutMs: 600_000,
        maxOutputBytes: 4096,
        terminationBarrier: true,
        onChildTerminated: () => {
          installerStopped = true
        }
      })
      if (installed.timedOut && !installerStopped) {
        throw new UncertainInstallState('The installer still owns the installation')
      }
      if (installed.code !== 0 || installed.timedOut) {
        return 'start-failed'
      }
      if (
        (await digest(join(plan.installDirectory, 'resources', 'app.asar'))) !==
        plan[kind].archiveSha256
      ) {
        return 'profile-check-failed'
      }
    } catch (error) {
      if (error instanceof UncertainInstallState) {
        throw error
      }
      return 'start-failed'
    }
    try {
      const child = spawnProcess({
        program: plan.executable,
        args: [`--user-data-dir=${plan.userData}`],
        cwd: plan.installDirectory,
        env: { ...env, PEGOLOTTI_INSTALL_PROBE: `${plan.id}:${kind}` },
        stdio: 'ignore',
        detached: true
      })
      await once(child, 'spawn')
      let exited = child.exitCode !== null || child.signalCode !== null
      const exit = once(child, 'exit').then(
        () => {
          exited = true
        },
        () => {
          exited = true
        }
      )
      const deadline = Date.now() + 120_000
      while (!exited && Date.now() < deadline) {
        const ready = await readFile(join(directory, `${kind}-ready.json`), 'utf8')
          .then(JSON.parse)
          .catch(() => null)
        if (ready?.id === plan.id && ready.processId === child.pid) {
          child.unref()
          return 'ready'
        }
        await delay(250)
      }
      if (!exited) {
        if (kind === 'incumbent') {
          child.unref()
          return 'readiness-expired'
        }
        child.kill()
        await Promise.race([exit, delay(10_000)])
        if (!exited) {
          throw new UncertainInstallState('The candidate still owns the installation')
        }
      }
      return 'readiness-expired'
    } catch (error) {
      if (error instanceof UncertainInstallState) {
        throw error
      }
      return 'start-failed'
    }
  }
  try {
    if (!(await lstat(join(plan.installDirectory, 'resources', 'app.asar'))).isFile()) {
      throw new UncertainInstallState('The installed archive is unavailable to the supervisor')
    }
    await write('armed')
    await installSequence({ waitForQuit, write, attempt })
  } catch {
    await write('supervision-failed', 'start-failed')
  }
  const settled = await Promise.any(
    ['installed', 'restored', 'cancelled'].map((stage) => lstat(join(directory, `${stage}.json`)))
  ).then(
    () => true,
    () => false
  )
  if (settled) {
    await Promise.all(
      ['candidate.exe', 'incumbent.exe'].map((name) =>
        unlink(join(directory, name)).catch(() => {})
      )
    )
  }
}

module.exports = { installSequence }
if (require.main === module && process.platform === 'win32') {
  void main(process.argv[2]).catch(() => {
    process.exitCode = 1
  })
}
