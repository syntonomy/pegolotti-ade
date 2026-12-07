import { constants } from 'node:fs'
import { open, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { createHash } from 'node:crypto'
import { isIP } from 'node:net'
import { runProcess } from '@orca/process-host'
import * as z from 'zod'
import { decodePairingOffer } from '../../../src/shared/remote-runtime/pairing/pairing.ts'
import { classifyRemotePairingHostname } from '../../../src/shared/remote-runtime/pairing/remote-pairing-address.ts'

const absolutePath = z.string().min(1).refine(isAbsolute)
const operatorCommandSchema = z
  .object({
    program: absolutePath,
    prefixArgs: z.array(absolutePath).max(1).default([])
  })
  .strict()
const configSchema = z
  .object({
    publicOrigin: z.string().url(),
    expectedEndpoint: z.string().url(),
    expectedPublicKeyB64: z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
    profilePath: absolutePath,
    codexHome: absolutePath,
    secretFile: absolutePath,
    port: z.number().int().min(0).max(65535).default(38489),
    command: operatorCommandSchema,
    runtimeCommand: operatorCommandSchema.optional()
  })
  .strict()

export async function readPrivateJson(filename) {
  const file = await open(filename, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const metadata = await file.stat()
    if (
      !metadata.isFile() ||
      metadata.size > 16_384 ||
      (metadata.mode & 0o777) !== 0o600 ||
      metadata.uid !== process.getuid()
    ) {
      throw new Error('Private regular file required')
    }
    return JSON.parse(await file.readFile('utf8'))
  } finally {
    await file.close()
  }
}

function within(child, parent) {
  const suffix = relative(parent, child)
  return suffix === '' || (suffix !== '..' && !suffix.startsWith(`..${sep}`) && !isAbsolute(suffix))
}

function publicUrl(value, protocol) {
  const url = new URL(value)
  if (
    url.protocol !== protocol ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    isIP(url.hostname.replace(/^\[|\]$/g, '')) !== 0 ||
    url.port === '0' ||
    classifyRemotePairingHostname(url.hostname) !== 'public' ||
    /\.(?:local|internal|localhost)$/i.test(url.hostname)
  ) {
    throw new Error('A fixed public TLS destination is required')
  }
  return url
}

export async function loadReviewBrokerConfig(filename) {
  // POSIX ownership/mode checks do not prove a private Windows ACL.
  if (process.platform === 'win32') {
    throw new Error('Private file ACL verification is required on Windows')
  }
  const config = configSchema.parse(await readPrivateJson(filename))
  const origin = publicUrl(config.publicOrigin, 'https:')
  if (origin.origin !== config.publicOrigin) {
    throw new Error('Canonical HTTPS origin required')
  }
  publicUrl(config.expectedEndpoint, 'wss:')
  const forbidden = [
    homedir(),
    join(homedir(), '.codex'),
    join(homedir(), 'Library', 'Containers', 'com.pegolotti.ade'),
    join(homedir(), 'Library', 'Application Support', 'Pegolotti ADE'),
    join(homedir(), '.config', 'Pegolotti ADE'),
    process.env.ORCA_USER_DATA,
    process.env.ORCA_USER_DATA_PATH,
    process.env.CODEX_HOME
  ]
    .filter(Boolean)
    .map((value) => resolve(value))
  for (const key of ['profilePath', 'codexHome']) {
    const canonical = await realpath(config[key])
    if (
      canonical !== resolve(config[key]) ||
      canonical === homedir() ||
      forbidden.slice(1).some((path) => within(canonical, path))
    ) {
      throw new Error('Usual profiles and account homes are forbidden')
    }
    const metadata = await stat(canonical)
    if (
      !metadata.isDirectory() ||
      (metadata.mode & 0o777) !== 0o700 ||
      metadata.uid !== process.getuid()
    ) {
      throw new Error('Private owned review directory required')
    }
    config[key] = canonical
  }
  if (!within(config.codexHome, config.profilePath) || config.codexHome === config.profilePath) {
    throw new Error('Review account home must be inside the isolated profile')
  }
  const ownership = await readPrivateJson(join(config.profilePath, 'mobile-review-host.json'))
  if (
    ownership.kind !== 'pegolotti-isolated-mobile-review-host' ||
    ownership.fictionalDataOnly !== true ||
    ownership.dedicatedServiceAccount !== true
  ) {
    throw new Error('A dedicated fictional review host is required')
  }
  for (const command of [config.command, config.runtimeCommand].filter(Boolean)) {
    command.program = await realpath(command.program)
    if (
      /^(?:sh|bash|zsh|fish|cmd(?:\.exe)?|powershell(?:\.exe)?|pwsh(?:\.exe)?)$/i.test(
        basename(command.program)
      )
    ) {
      throw new Error('A direct operator executable is required')
    }
    command.prefixArgs = await Promise.all(command.prefixArgs.map((value) => realpath(value)))
  }
  const secret = z
    .object({
      username: z
        .string()
        .min(1)
        .max(128)
        .regex(/^[^:\r\n]+$/),
      password: z
        .string()
        .min(32)
        .max(256)
        .regex(/^[^\r\n]+$/)
    })
    .strict()
    .parse(await readPrivateJson(config.secretFile))
  return {
    ...config,
    authorizationDigest: createHash('sha256')
      .update(`Basic ${Buffer.from(`${secret.username}:${secret.password}`).toString('base64')}`)
      .digest()
  }
}

export function createReviewPairingCommand(config) {
  return async (signal, scope = 'mobile') => {
    if (scope !== 'mobile' && scope !== 'runtime') {
      throw new Error('Unsupported review client')
    }
    const command = scope === 'mobile' ? config.command : config.runtimeCommand
    if (!command) {
      throw new Error('Runtime review is not configured')
    }
    // Keep HOME unchanged; never inherit provider secrets, remote routing or a user's CODEX_HOME.
    const env = Object.fromEntries(
      ['PATH', 'HOME', 'USER', 'LOGNAME', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL']
        .filter((key) => process.env[key] !== undefined)
        .map((key) => [key, process.env[key]])
    )
    Object.assign(env, {
      ORCA_USER_DATA: config.profilePath,
      ORCA_USER_DATA_PATH: config.profilePath,
      CODEX_HOME: config.codexHome,
      ORCA_BACKGROUND_LAUNCH: '1',
      NO_COLOR: '1'
    })
    const result = await runProcess({
      program: command.program,
      args: [
        ...command.prefixArgs,
        ...(scope === 'mobile' ? ['pair', '--mobile', '--new-device'] : []),
        '--address',
        config.expectedEndpoint,
        '--json'
      ],
      cwd: config.profilePath,
      env,
      signal,
      timeoutMs: 10_000,
      maxOutputBytes: 65_536,
      killOnOutputLimit: true,
      terminationBarrier: true
    })
    if (
      result.code !== 0 ||
      result.signal ||
      result.timedOut ||
      result.outputTruncated ||
      signal.aborted
    ) {
      throw new Error('Pairing command did not complete')
    }
    const response = JSON.parse(result.stdout)
    const offer = response.result
    const now = Date.now()
    const maximumLifetime = scope === 'mobile' ? 630_000 : 3_630_000
    if (
      response.ok !== true ||
      offer?.available !== true ||
      offer.scope !== scope ||
      !z.uuid().safeParse(offer.deviceId).success ||
      offer.endpoint !== config.expectedEndpoint ||
      typeof offer.pairingUrl !== 'string' ||
      !Number.isSafeInteger(offer.offerExpiresAt) ||
      offer.offerExpiresAt <= now ||
      offer.offerExpiresAt > now + maximumLifetime
    ) {
      throw new Error('Invalid review pairing result')
    }
    const decoded = decodePairingOffer(offer.pairingUrl)
    if (
      decoded.scope !== scope ||
      decoded.endpoint !== config.expectedEndpoint ||
      decoded.relay ||
      decoded.publicKeyB64 !== config.expectedPublicKeyB64 ||
      decoded.pairedDeviceId !== offer.deviceId
    ) {
      throw new Error('Pairing identity does not match the review host')
    }
    return { pairingUrl: offer.pairingUrl, expiresAt: offer.offerExpiresAt, scope }
  }
}
