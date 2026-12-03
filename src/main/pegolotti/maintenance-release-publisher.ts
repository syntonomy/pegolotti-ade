import { createPublicKey, verify, type KeyObject } from 'node:crypto'
import { lstat, realpath } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import type { PegolottiSignedReleaseImport } from '../../shared/pegolotti-maintenance-validation'
import {
  openLocalRegularFile,
  readLocalFileBounded
} from '../filesystem/local-file-io/local-regular-file-read'
import type { MaintenanceSourceReview } from './maintenance-delivery-evidence'
import type { MaintenanceDeliveryAccess } from './maintenance-delivery-access'
import {
  MAX_PROOF_BYTES,
  MAX_SIGNATURE_BYTES,
  sameReleaseFile,
  verifyPegolottiReleaseStatement,
  type ReleaseVerification,
  type VerifyReleaseSignature
} from './maintenance-release-proof'

async function readReleaseRecord(directory: string, name: string, limit: number): Promise<Buffer> {
  const path = join(directory, name)
  const before = await lstat(path)
  if (!before.isFile() || before.size > limit) {
    throw new Error('Pièce de publication indisponible.')
  }
  const { handle, stats } = await openLocalRegularFile(path)
  try {
    if (!sameReleaseFile(before, stats)) {
      throw new Error('La pièce de publication a changé.')
    }
    const bytes = await readLocalFileBounded(handle, limit, stats.size)
    if (bytes.length !== stats.size || !sameReleaseFile(before, await handle.stat())) {
      throw new Error('La pièce de publication a changé.')
    }
    return bytes
  } finally {
    await handle.close()
  }
}

async function readPegolottiReleaseFolder(
  input: {
    directory: string
    review: MaintenanceSourceReview
    runningVersion: string
    platform: NodeJS.Platform
    architecture: NodeJS.Architecture
  },
  verifySignature: VerifyReleaseSignature
): Promise<ReleaseVerification> {
  if (!isAbsolute(input.directory)) {
    return { status: 'refused', reason: 'artifact-unavailable' }
  }
  try {
    const directory = await realpath(input.directory)
    const [statement, signature] = await Promise.all([
      readReleaseRecord(directory, 'release.json', MAX_PROOF_BYTES),
      readReleaseRecord(directory, 'release.sig', MAX_SIGNATURE_BYTES)
    ])
    const suffix = { win32: 'exe', darwin: 'zip', linux: 'AppImage' }[
      input.platform as 'win32' | 'darwin' | 'linux'
    ]
    if (!suffix) {
      return { status: 'refused', reason: 'different-release' }
    }
    return await verifyPegolottiReleaseStatement(
      {
        ...input,
        expected: { review: input.review, runningVersion: input.runningVersion },
        statement,
        signature,
        artifacts: {
          directory,
          candidateFile: `candidate.${suffix}`,
          incumbentFile: `incumbent.${suffix}`
        }
      },
      verifySignature
    )
  } catch {
    return { status: 'refused', reason: 'artifact-unavailable' }
  }
}

export function verifyPegolottiReleaseFolder(
  input: Parameters<typeof readPegolottiReleaseFolder>[0] & { publisher: KeyObject }
): Promise<ReleaseVerification> {
  return readPegolottiReleaseFolder(
    input,
    (statement, signature) =>
      signature.length === 64 && verify(null, statement, input.publisher, signature)
  )
}

export function readPegolottiReleasePublisher(
  encodedKey = process.env.PEGOLOTTI_RELEASE_PUBLIC_KEY
): KeyObject | null {
  if (!encodedKey || encodedKey.length > 128 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encodedKey)) {
    return null
  }
  try {
    const key = createPublicKey({
      key: Buffer.from(encodedKey, 'base64'),
      format: 'der',
      type: 'spki'
    })
    return key.asymmetricKeyType === 'ed25519' ? key : null
  } catch {
    return null
  }
}

export async function importPegolottiSignedRelease(input: {
  directory: string
  publisher: KeyObject
  review: MaintenanceSourceReview
  runningVersion: string
  platform: NodeJS.Platform
  architecture: NodeJS.Architecture
  journal: MaintenanceDeliveryAccess
  isCurrent: () => boolean
}): Promise<PegolottiSignedReleaseImport> {
  const result = await verifyPegolottiReleaseFolder(input)
  if (result.status === 'refused') {
    return result
  }
  if (!input.isCurrent()) {
    return { status: 'refused', reason: 'source-changed' }
  }
  try {
    await input.journal.recordValidation(result.proof.request, result.proof)
    const review = await input.journal.readSourceReview(input.review.scope)
    return review ? { status: 'recorded', review } : { status: 'refused', reason: 'source-changed' }
  } catch {
    return { status: 'refused', reason: 'source-changed' }
  }
}
