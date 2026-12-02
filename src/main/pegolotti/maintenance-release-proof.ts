import { createHash } from 'node:crypto'
import type { Stats } from 'node:fs'
import { lstat, realpath } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import { z } from 'zod'
import desktopProduct from '../../../resources/pegolotti/product.json'
import {
  compareAppVersions,
  isValidAppVersion
} from '../../shared/app-lifecycle/identity/app-version'
import { isDescendantOrEqualExact } from '../filesystem/local-file-io/filesystem-path-containment'
import { openLocalRegularFile } from '../filesystem/local-file-io/local-regular-file-read'
import {
  candidateSchema,
  isCoherentMaintenanceCandidate,
  reviewSchema,
  validationSchema,
  type MaintenanceCandidate,
  type MaintenanceSourceReview,
  type MaintenanceValidationProof
} from './maintenance-delivery-evidence'

export const MAX_PROOF_BYTES = 256 * 1024
export const MAX_SIGNATURE_BYTES = 64 * 1024
const MAX_ARTIFACT_BYTES = 8 * 1024 * 1024 * 1024
const artifactInfo = z.strictObject({
  version: z.string().max(100).refine(isValidAppVersion),
  byteLength: z.number().int().positive().max(MAX_ARTIFACT_BYTES),
  archiveSha256: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  requiredFreeBytes: z
    .number()
    .int()
    .positive()
    .max(40 * 1024 * 1024 * 1024)
    .optional()
})
const releaseStatementSchema = z.strictObject({
  scheme: z.literal('pegolotti-maintenance-release/v1'),
  appId: z.literal(desktopProduct.appId),
  platform: z.enum(['win32', 'darwin', 'linux']),
  architecture: z.enum(['x64', 'arm64']),
  request: candidateSchema,
  artifacts: z.strictObject({ candidate: artifactInfo, incumbent: artifactInfo }),
  recipe: validationSchema.omit({
    measuredArtifactSha256: true,
    measuredIncumbentSha256: true,
    signedProofSha256: true,
    signedVersions: true
  })
})

type ReleaseArtifacts = {
  directory: string
  candidateFile: string
  incumbentFile: string
}

type SignedReleaseInput = {
  expected:
    | { request: MaintenanceCandidate }
    | { review: MaintenanceSourceReview; runningVersion: string }
  statement: Uint8Array
  signature: Uint8Array
  platform: NodeJS.Platform
  architecture: NodeJS.Architecture
  artifacts: ReleaseArtifacts
}

export type VerifyReleaseSignature = (
  statement: Buffer,
  signature: Buffer
) => boolean | Promise<boolean>

export type ReleaseVerification =
  | {
      status: 'attested'
      proof: MaintenanceValidationProof
      candidateVersion: string
      incumbentVersion: string
      archives?: { candidate: string; incumbent: string; requiredFreeBytes: number }
    }
  | {
      status: 'refused'
      reason:
        | 'invalid-statement'
        | 'untrusted-signature'
        | 'different-release'
        | 'artifact-unavailable'
        | 'artifact-mismatch'
    }

export function sameReleaseFile(left: Stats, right: Stats): boolean {
  return (
    left.isFile() &&
    right.isFile() &&
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.size === right.size &&
    left.mtimeMs === right.mtimeMs &&
    left.ctimeMs === right.ctimeMs
  )
}

async function measureReleaseArtifact(
  directory: string,
  root: string,
  file: string,
  byteLength: number
): Promise<string> {
  const requested = resolve(directory, file)
  if (
    !file ||
    isAbsolute(file) ||
    requested === directory ||
    !isDescendantOrEqualExact(requested, directory)
  ) {
    throw new Error('Un artefact doit se trouver dans le dossier de recette.')
  }
  const [before, resolved] = await Promise.all([lstat(requested), realpath(requested)])
  if (!before.isFile() || before.size !== byteLength || !isDescendantOrEqualExact(resolved, root)) {
    throw new Error('L’artefact de recette est indisponible.')
  }
  const { handle, stats } = await openLocalRegularFile(resolved)
  try {
    if (!sameReleaseFile(before, stats)) {
      throw new Error('L’artefact a changé avant la lecture.')
    }
    const hash = createHash('sha256')
    let bytesRead = 0
    // Include one extra byte to detect growth while keeping the read bounded by the signed size.
    for await (const chunk of handle.createReadStream({
      autoClose: false,
      start: 0,
      end: byteLength
    })) {
      bytesRead += Buffer.byteLength(chunk)
      hash.update(chunk)
    }
    const [after, namedFile] = await Promise.all([handle.stat(), lstat(requested)])
    if (
      bytesRead !== byteLength ||
      !sameReleaseFile(before, after) ||
      !sameReleaseFile(before, namedFile)
    ) {
      throw new Error('L’artefact a changé pendant la lecture.')
    }
    return hash.digest('hex')
  } finally {
    await handle.close()
  }
}

function parseReleaseStatement(bytes: Buffer): z.infer<typeof releaseStatementSchema> | null {
  try {
    return releaseStatementSchema.parse(
      JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    )
  } catch {
    return null
  }
}

export async function verifyPegolottiReleaseProof(
  input: Omit<SignedReleaseInput, 'expected'> & { request: MaintenanceCandidate },
  verifySignature: VerifyReleaseSignature
): Promise<ReleaseVerification> {
  return verifyPegolottiReleaseStatement(
    { ...input, expected: { request: input.request } },
    verifySignature
  )
}

export async function verifyPegolottiReleaseStatement(
  input: SignedReleaseInput,
  verifySignature: VerifyReleaseSignature
): Promise<ReleaseVerification> {
  if (input.statement.byteLength === 0 || input.statement.byteLength > MAX_PROOF_BYTES) {
    return { status: 'refused', reason: 'invalid-statement' }
  }
  if (input.signature.byteLength === 0 || input.signature.byteLength > MAX_SIGNATURE_BYTES) {
    return { status: 'refused', reason: 'untrusted-signature' }
  }
  const bytes = Buffer.from(input.statement)
  const signature = Buffer.from(input.signature)
  const { expected } = input
  const { platform, architecture, artifacts } = input
  const { directory, candidateFile, incumbentFile } = artifacts
  const signatureAccepted = await Promise.resolve()
    .then(() => verifySignature(Buffer.from(bytes), signature))
    .catch(() => false)
  if (signatureAccepted !== true) {
    return { status: 'refused', reason: 'untrusted-signature' }
  }
  const release = parseReleaseStatement(bytes)
  if (!release) {
    return { status: 'refused', reason: 'invalid-statement' }
  }
  const request = release.request
  const expectedSource =
    'request' in expected
      ? candidateSchema.safeParse(expected.request)
      : reviewSchema.safeParse(expected.review)
  const sameSource =
    expectedSource.success &&
    ('request' in expected
      ? JSON.stringify(request) === JSON.stringify(expectedSource.data)
      : JSON.stringify(reviewSchema.parse(request)) === JSON.stringify(expectedSource.data) &&
        isValidAppVersion(expected.runningVersion) &&
        release.artifacts.incumbent.version === expected.runningVersion &&
        compareAppVersions(release.artifacts.candidate.version, expected.runningVersion) > 0)
  if (
    !sameSource ||
    release.platform !== platform ||
    release.architecture !== architecture ||
    !isCoherentMaintenanceCandidate(request)
  ) {
    return { status: 'refused', reason: 'different-release' }
  }
  if (!isAbsolute(directory)) {
    return { status: 'refused', reason: 'artifact-unavailable' }
  }
  try {
    const staging = resolve(directory)
    const root = await realpath(staging)
    const measuredArtifactSha256 = await measureReleaseArtifact(
      staging,
      root,
      candidateFile,
      release.artifacts.candidate.byteLength
    )
    if (measuredArtifactSha256 !== request.candidate.sha256) {
      return { status: 'refused', reason: 'artifact-mismatch' }
    }
    const measuredIncumbentSha256 = await measureReleaseArtifact(
      staging,
      root,
      incumbentFile,
      release.artifacts.incumbent.byteLength
    )
    if (measuredIncumbentSha256 !== request.incumbent.sha256) {
      return { status: 'refused', reason: 'artifact-mismatch' }
    }
    return {
      status: 'attested',
      proof: {
        request,
        validation: {
          ...release.recipe,
          measuredArtifactSha256,
          measuredIncumbentSha256,
          signedProofSha256: createHash('sha256').update(bytes).digest('hex'),
          signedVersions: {
            candidate: release.artifacts.candidate.version,
            incumbent: release.artifacts.incumbent.version
          }
        }
      },
      candidateVersion: release.artifacts.candidate.version,
      incumbentVersion: release.artifacts.incumbent.version,
      ...(release.artifacts.candidate.archiveSha256 &&
      release.artifacts.incumbent.archiveSha256 &&
      release.artifacts.candidate.requiredFreeBytes &&
      release.artifacts.incumbent.requiredFreeBytes
        ? {
            archives: {
              candidate: release.artifacts.candidate.archiveSha256,
              incumbent: release.artifacts.incumbent.archiveSha256,
              requiredFreeBytes: Math.max(
                release.artifacts.candidate.requiredFreeBytes,
                release.artifacts.incumbent.requiredFreeBytes
              )
            }
          }
        : {})
    }
  } catch {
    return { status: 'refused', reason: 'artifact-unavailable' }
  }
}
