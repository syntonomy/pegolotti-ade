import { mkdtemp, mkdir, writeFile, rm, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { spawnProcess } from '@orca/process-host'
import { expect, it } from 'vitest'

it('keeps mobile and operator-enabled runtime invitations behind validated same-origin POSTs', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pegolotti-review-broker-')))
  const profilePath = join(root, 'profile')
  const codexHome = join(profilePath, 'account')
  const secretFile = join(root, 'basic.json')
  const configFile = join(root, 'config.json')
  const cli = join(root, 'owner-cli.mjs')
  const runtimeOperator = join(root, 'runtime-operator.mjs')
  const publicOrigin = 'https://review.example.com'
  const expectedEndpoint = 'wss://review.example.com/ade-rpc'
  const key = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='
  const authorization = `Basic ${Buffer.from('reviewer:fictional-test-password-0000000000000000').toString('base64')}`
  const firstUrl = `orca://pair?code=${Buffer.from(
    JSON.stringify({
      v: 2,
      scope: 'mobile',
      endpoint: expectedEndpoint,
      deviceToken: 'a'.repeat(48),
      publicKeyB64: key,
      pairedDeviceId: '00000000-0000-4000-8000-000000000001'
    })
  ).toString('base64url')}`
  const secondUrl = `orca://pair?code=${Buffer.from(
    JSON.stringify({
      v: 2,
      scope: 'mobile',
      endpoint: expectedEndpoint,
      deviceToken: 'b'.repeat(48),
      publicKeyB64: key,
      pairedDeviceId: '00000000-0000-4000-8000-000000000002'
    })
  ).toString('base64url')}`
  const runtimeUrl = `orca://pair?code=${Buffer.from(
    JSON.stringify({
      v: 2,
      scope: 'runtime',
      endpoint: expectedEndpoint,
      deviceToken: 'c'.repeat(48),
      publicKeyB64: key,
      pairedDeviceId: '00000000-0000-4000-8000-000000000003'
    })
  ).toString('base64url')}`
  let child
  let stderr = ''
  const launchBroker = async () => {
    child = spawnProcess({
      program: process.execPath,
      args: [
        '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON',
        '--import',
        'tsx',
        resolve(import.meta.dirname, 'mobile-review-broker.mjs'),
        `--config=${configFile}`
      ],
      env: {
        ...process.env,
        ORCA_BACKGROUND_LAUNCH: '1',
        OPENAI_API_KEY: 'must-not-reach-child-cli',
        REVIEW_AUTH_PASSWORD: 'must-not-reach-child-cli'
      },
      stdio: ['ignore', 'pipe', 'pipe']
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString()
    })
    const lines = createInterface({ input: child.stdout })
    const [line] = await Promise.race([
      once(lines, 'line', { signal: AbortSignal.timeout(10_000) }),
      once(child, 'close').then(() => {
        throw new Error(`Fixture broker stopped: ${stderr}`)
      })
    ])
    lines.close()
    return `http://127.0.0.1:${JSON.parse(line).port}`
  }
  const stopBroker = async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'close')
      child.kill('SIGTERM')
      await exited
    }
  }
  try {
    await mkdir(profilePath, { mode: 0o700 })
    await mkdir(codexHome, { mode: 0o700 })
    await writeFile(
      join(profilePath, 'mobile-review-host.json'),
      JSON.stringify({
        kind: 'pegolotti-isolated-mobile-review-host',
        fictionalDataOnly: true,
        dedicatedServiceAccount: true
      }),
      { mode: 0o600 }
    )
    await writeFile(
      secretFile,
      JSON.stringify({
        username: 'reviewer',
        password: 'fictional-test-password-0000000000000000'
      }),
      { mode: 0o600 }
    )
    await writeFile(
      join(profilePath, 'offers.json'),
      JSON.stringify([
        {
          pairingUrl: firstUrl,
          deviceId: '00000000-0000-4000-8000-000000000001',
          endpoint: expectedEndpoint
        },
        {
          pairingUrl: secondUrl,
          deviceId: '00000000-0000-4000-8000-000000000002',
          endpoint: expectedEndpoint
        },
        {
          pairingUrl: 'private-invalid-offer',
          deviceId: 'bad',
          endpoint: 'wss://wrong.example.com'
        }
      ])
    )
    await writeFile(
      cli,
      `import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
const expected = ['pair','--mobile','--new-device','--address','wss://review.example.com/ade-rpc','--json'];
if (JSON.stringify(process.argv.slice(2)) !== JSON.stringify(expected) ||
    process.env.ORCA_USER_DATA_PATH !== process.env.ORCA_USER_DATA ||
    process.env.CODEX_HOME !== join(process.env.ORCA_USER_DATA, 'account') ||
    process.env.OPENAI_API_KEY || process.env.REVIEW_AUTH_PASSWORD) process.exit(2);
const file = join(process.env.ORCA_USER_DATA, 'offers.json');
const offers = JSON.parse(await readFile(file, 'utf8'));
const offer = offers.shift();
await writeFile(file, JSON.stringify(offers));
console.error('private-cli-stderr');
console.log(JSON.stringify({ok:true,result:{available:true,scope:'mobile',offerExpiresAt:Date.now()+600000,...offer}}));
`
    )
    const config = {
      publicOrigin,
      expectedEndpoint,
      expectedPublicKeyB64: key,
      profilePath,
      codexHome,
      secretFile,
      port: 0,
      command: { program: process.execPath, prefixArgs: [cli] }
    }
    await writeFile(configFile, JSON.stringify(config), { mode: 0o600 })
    let address = await launchBroker()
    const post = (headers = {}, body = 'action=pair') =>
      fetch(`${address}/pair`, {
        method: 'POST',
        headers: {
          origin: publicOrigin,
          'content-type': 'application/x-www-form-urlencoded',
          ...headers
        },
        body
      })
    expect((await post()).status).toBe(401)
    expect((await post({ authorization }, 'action=pair-runtime')).status).toBe(400)
    const landing = await fetch(address, { headers: { authorization } })
    expect(await landing.text()).not.toContain('orca://pair')
    expect((await post({ authorization, origin: 'https://other.example.com' })).status).toBe(403)
    const first = await post({ authorization })
    expect(first.status).toBe(200)
    expect(first.headers.get('cache-control')).toBe('no-store')
    expect(first.headers.get('access-control-allow-origin')).toBeNull()
    expect(await first.text()).toContain(firstUrl)
    const second = await post({ authorization })
    expect(second.status).toBe(200)
    expect(await second.text()).toContain(secondUrl)
    const invalid = await post({ authorization })
    expect(invalid.status).toBe(503)
    expect(await invalid.text()).not.toContain('private-invalid-offer')
    await stopBroker()
    await writeFile(
      join(profilePath, 'runtime-offers.json'),
      JSON.stringify([
        {
          pairingUrl: runtimeUrl,
          deviceId: '00000000-0000-4000-8000-000000000003',
          expiry: 'native-hour'
        },
        {
          pairingUrl: firstUrl,
          deviceId: '00000000-0000-4000-8000-000000000001',
          expiry: 'native-hour'
        },
        {
          pairingUrl: runtimeUrl,
          deviceId: '00000000-0000-4000-8000-000000000003',
          expiry: null
        },
        {
          pairingUrl: runtimeUrl,
          deviceId: '00000000-0000-4000-8000-000000000003',
          expiry: 4_000_000_000_000
        }
      ])
    )
    await writeFile(
      runtimeOperator,
      `import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
const expected = ['--address','wss://review.example.com/ade-rpc','--json'];
if (JSON.stringify(process.argv.slice(2)) !== JSON.stringify(expected) ||
    process.env.ORCA_USER_DATA_PATH !== process.env.ORCA_USER_DATA ||
    process.env.CODEX_HOME !== join(process.env.ORCA_USER_DATA, 'account') ||
    process.env.OPENAI_API_KEY || process.env.REVIEW_AUTH_PASSWORD) process.exit(2);
const file = join(process.env.ORCA_USER_DATA, 'runtime-offers.json');
const offers = JSON.parse(await readFile(file, 'utf8'));
const offer = offers.shift();
await writeFile(file, JSON.stringify(offers));
console.error('private-runtime-stderr');
console.log(JSON.stringify({ok:true,result:{available:true,scope:'runtime',endpoint:'wss://review.example.com/ade-rpc',pairingUrl:offer.pairingUrl,deviceId:offer.deviceId,offerExpiresAt:offer.expiry==='native-hour'?Date.now()+3600000:offer.expiry}}));
`
    )
    await writeFile(
      configFile,
      JSON.stringify({
        ...config,
        runtimeCommand: { program: process.execPath, prefixArgs: [runtimeOperator] }
      }),
      { mode: 0o600 }
    )
    address = await launchBroker()
    expect((await post({}, 'action=pair-runtime')).status).toBe(401)
    expect(
      (await post({ authorization, origin: 'https://other.example.com' }, 'action=pair-runtime'))
        .status
    ).toBe(403)
    expect((await post({ authorization }, 'action=pair-runtime&scope=runtime')).status).toBe(400)
    const runtime = await post({ authorization }, 'action=pair-runtime')
    expect(runtime.status).toBe(200)
    expect(await runtime.text()).toContain(runtimeUrl)
    const mobileMismatch = await post({ authorization }, 'action=pair-runtime')
    expect(mobileMismatch.status).toBe(503)
    expect(await mobileMismatch.text()).not.toContain(firstUrl)
    const unbounded = await post({ authorization }, 'action=pair-runtime')
    expect(unbounded.status).toBe(503)
    expect(await unbounded.text()).not.toContain(runtimeUrl)
    const tooLong = await post({ authorization }, 'action=pair-runtime')
    expect(tooLong.status).toBe(503)
    expect(stderr).toBe('')
  } finally {
    await stopBroker()
    await rm(root, { recursive: true, force: true })
  }
}, 30_000)
