import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'

const root = '/opt/pegolotti'
const profile = '/state/profile'
const provenance = JSON.parse(
  await readFile(join(root, 'out/review-build-provenance.json'), 'utf8')
)
if (
  process.platform !== 'linux' ||
  process.getuid() !== 10001 ||
  process.env.HOME !== '/state/home' ||
  process.env.CODEX_HOME !== '/state/profile/account' ||
  process.env.ORCA_USER_DATA_PATH !== profile ||
  process.env.ORCA_SERVE_RUNTIME !== 'electron' ||
  process.env.ORCA_DEV_USER_DATA_PATH !== profile ||
  process.env.ORCA_BACKGROUND_LAUNCH !== '1'
) {
  throw new Error('Review container identity mismatch')
}
process.umask(0o077)
for (const path of [
  '/state/home/.config',
  '/state/home/.cache',
  profile,
  '/state/profile/account',
  '/state/workspaces',
  '/state/config'
]) {
  await mkdir(path, { recursive: true, mode: 0o700 })
}
const marker = join(profile, 'mobile-review-host.json')
try {
  await writeFile(
    marker,
    JSON.stringify({
      kind: 'pegolotti-isolated-mobile-review-host',
      fictionalDataOnly: true,
      dedicatedServiceAccount: true,
      initializedBySourceCommit: provenance.sourceCommit
    }),
    { mode: 0o600, flag: 'wx' }
  )
} catch (error) {
  if (error.code !== 'EEXIST') {
    throw error
  }
  const previous = JSON.parse(await readFile(marker, 'utf8'))
  if (
    previous.kind !== 'pegolotti-isolated-mobile-review-host' ||
    previous.fictionalDataOnly !== true ||
    previous.dedicatedServiceAccount !== true
  ) {
    throw new Error('Refusing unowned review state')
  }
}
const stop = new AbortController()
process.once('SIGTERM', () => stop.abort())
process.once('SIGINT', () => stop.abort())
const environment = { ...process.env }
delete environment.ELECTRON_RUN_AS_NODE
// Serve mode intentionally skips Pegolotti IPC, tools and provisioning; run the normal desktop on a private display.
const served = await runProcess({
  program: '/usr/bin/dbus-run-session',
  args: [
    '--',
    '/usr/bin/xvfb-run',
    '-a',
    '--server-args=-screen 0 1440x1100x24 -nolisten tcp',
    join(root, 'node_modules/electron/dist/electron'),
    '.',
    `--user-data-dir=${profile}`,
    '--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port=9222'
  ],
  cwd: root,
  env: environment,
  stdio: 'inherit',
  timeoutMs: null,
  terminationBarrier: true,
  signal: stop.signal
})
process.exitCode = stop.signal.aborted ? 0 : (served.code ?? 1)
