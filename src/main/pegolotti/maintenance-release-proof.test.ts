import { createHash, generateKeyPairSync, sign, verify } from 'node:crypto'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import desktopProduct from '../../../resources/pegolotti/product.json'
import { maintenanceDeliveryStage } from './maintenance-delivery-evidence'
import {
  importPegolottiSignedRelease,
  readPegolottiReleasePublisher
} from './maintenance-release-publisher'
import { verifyPegolottiReleaseProof } from './maintenance-release-proof'
import { PegolottiLogStore } from './pegolotti-logs'

const request = {
  incidentBuild: '1.0.0+aaaaaaaaaaaa',
  scope: {
    profileId: 'profil-restaurateur',
    incidentId: 'incident-demarrage',
    taskId: 'task-reparer',
    dispatchId: 'dispatch-reparer'
  },
  source: {
    status: 'checks-required',
    worktreeId: 'depot::worker',
    baseCommit: 'a'.repeat(40),
    commit: 'b'.repeat(40)
  },
  incumbent: {
    commit: 'a'.repeat(40),
    sha256: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824'
  },
  candidate: {
    commit: 'b'.repeat(40),
    sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
  }
} as const

const statement = {
  scheme: 'pegolotti-maintenance-release/v1',
  appId: desktopProduct.appId,
  platform: 'win32',
  architecture: 'x64',
  request,
  artifacts: {
    candidate: {
      version: '1.0.1',
      byteLength: 3,
      archiveSha256: 'c'.repeat(64),
      requiredFreeBytes: 100
    },
    incumbent: {
      version: '1.0.0',
      byteLength: 5,
      archiveSha256: 'd'.repeat(64),
      requiredFreeBytes: 200
    }
  },
  recipe: {
    id: 'rapport-recette-9',
    isolatedProfileId: 'profil-provisoire-recette',
    cleanSource: true,
    typecheck: 'passed',
    regression: 'passed',
    isolatedStartup: 'passed',
    profileCompatibility: 'passed',
    rollbackCompatibility: 'passed'
  }
} as const

async function withReleaseFixture(
  run: (paths: { root: string; staging: string }) => Promise<void>
) {
  const temp = await realpath(tmpdir())
  const root = await realpath(await mkdtemp(join(temp, 'pegolotti-release-proof-')))
  try {
    const staging = join(root, 'staging')
    await mkdir(staging)
    await Promise.all([
      writeFile(join(staging, 'candidate.bin'), 'abc'),
      writeFile(join(staging, 'incumbent.bin'), 'hello')
    ])
    await run({ root, staging })
  } finally {
    if (dirname(root) === temp) {
      await rm(root, { recursive: true, force: true })
    }
  }
}

const signingKeys = generateKeyPairSync('ed25519')
const trustRelease = (content: Buffer, signature: Buffer): boolean =>
  verify(null, content, signingKeys.publicKey, signature)

function signedInput(directory: string, content: unknown = statement) {
  const bytes = Buffer.from(JSON.stringify(content))
  return {
    request,
    statement: bytes,
    signature: sign(null, bytes, signingKeys.privateKey),
    platform: 'win32' as const,
    architecture: 'x64' as const,
    artifacts: { directory, candidateFile: 'candidate.bin', incumbentFile: 'incumbent.bin' }
  }
}

it('measures the two signed artifacts and returns a proof consumable by the journal without recording it', async () => {
  await withReleaseFixture(async ({ root, staging }) => {
    const logs = new PegolottiLogStore(join(root, 'logs'), request.incidentBuild)
    const journal = logs.maintenanceDelivery
    journal.recordSourceReview(request)
    const input = signedInput(staging)
    const result = await verifyPegolottiReleaseProof(input, trustRelease)
    expect(result).toMatchObject({
      status: 'attested',
      candidateVersion: '1.0.1',
      incumbentVersion: '1.0.0',
      archives: { candidate: 'c'.repeat(64), incumbent: 'd'.repeat(64), requiredFreeBytes: 200 },
      proof: {
        request,
        validation: {
          ...statement.recipe,
          measuredArtifactSha256: request.candidate.sha256,
          measuredIncumbentSha256: request.incumbent.sha256
        }
      }
    })
    if (result.status !== 'attested') {
      throw new Error('Fixture signature was not accepted.')
    }
    expect(journal.read(request.scope)).toBeNull()
    expect(maintenanceDeliveryStage(journal.recordValidation(request, result.proof))).toBe(
      'verified'
    )
    const reopened = new PegolottiLogStore(join(root, 'logs'), request.incidentBuild)
    expect(reopened.maintenanceDelivery.read(request.scope)?.validation.signedProofSha256).toBe(
      createHash('sha256').update(input.statement).digest('hex')
    )
    const authorization = reopened.maintenanceDelivery.authorize(request.scope, 'décision', {
      processId: 100,
      instanceId: 'release-before-install',
      profileId: request.scope.profileId
    })
    expect(maintenanceDeliveryStage(authorization)).toBe('candidate-pending')
  })
})

it('rejects an untrusted signature and a trusted re-signed proof for another dispatch or target', async () => {
  const input = signedInput('unused because authority must be resolved first')
  const unknownSigner = generateKeyPairSync('ed25519')
  await expect(
    verifyPegolottiReleaseProof(
      { ...input, signature: sign(null, input.statement, unknownSigner.privateKey) },
      trustRelease
    )
  ).resolves.toEqual({ status: 'refused', reason: 'untrusted-signature' })
  await expect(
    verifyPegolottiReleaseProof(
      signedInput(input.artifacts.directory, {
        ...statement,
        request: { ...request, scope: { ...request.scope, dispatchId: 'autre-dispatch' } }
      }),
      trustRelease
    )
  ).resolves.toEqual({ status: 'refused', reason: 'different-release' })
  await expect(
    verifyPegolottiReleaseProof({ ...input, architecture: 'arm64' }, trustRelease)
  ).resolves.toEqual({ status: 'refused', reason: 'different-release' })
})

it('imports a release signed by the configured publisher for the running build and exact mission', async () => {
  await withReleaseFixture(async ({ root, staging }) => {
    const journal = new PegolottiLogStore(join(root, 'logs'), request.incidentBuild)
      .maintenanceDelivery
    journal.recordSourceReview(request)
    const input = signedInput(staging)
    await Promise.all([
      writeFile(join(staging, 'release.json'), input.statement),
      writeFile(join(staging, 'release.sig'), input.signature),
      writeFile(join(staging, 'candidate.exe'), 'abc'),
      writeFile(join(staging, 'incumbent.exe'), 'hello')
    ])
    const encodedKey = signingKeys.publicKey
      .export({ format: 'der', type: 'spki' })
      .toString('base64')
    const publisher = readPegolottiReleasePublisher(encodedKey)!
    const importInput = {
      directory: staging,
      publisher,
      review: request,
      runningVersion: '1.0.0',
      platform: input.platform,
      architecture: input.architecture,
      journal,
      isCurrent: () => true
    }
    await expect(
      importPegolottiSignedRelease({ ...importInput, runningVersion: '1.0.1' })
    ).resolves.toEqual({ status: 'refused', reason: 'different-release' })
    await expect(
      importPegolottiSignedRelease({ ...importInput, isCurrent: () => false })
    ).resolves.toEqual({ status: 'refused', reason: 'source-changed' })
    expect(journal.read(request.scope)).toBeNull()
    await expect(importPegolottiSignedRelease(importInput)).resolves.toMatchObject({
      status: 'recorded',
      review: { delivery: 'verified', signedVersions: { incumbent: '1.0.0', candidate: '1.0.1' } }
    })
    const reopened = new PegolottiLogStore(join(root, 'logs'), request.incidentBuild)
      .maintenanceDelivery
    expect(reopened.readSourceReview(request.scope)?.signedVersions).toEqual({
      incumbent: '1.0.0',
      candidate: '1.0.1'
    })
    await writeFile(join(staging, 'candidate.exe'), 'xyz')
    await expect(importPegolottiSignedRelease(importInput)).resolves.toEqual({
      status: 'refused',
      reason: 'artifact-mismatch'
    })
  })
})

it('refuses tampering in either artifact and a path outside the staging root', async () => {
  await withReleaseFixture(async ({ root, staging }) => {
    const input = signedInput(staging)
    await writeFile(join(staging, 'candidate.bin'), 'xyz')
    await expect(verifyPegolottiReleaseProof(input, trustRelease)).resolves.toEqual({
      status: 'refused',
      reason: 'artifact-mismatch'
    })
    await writeFile(join(staging, 'candidate.bin'), 'abc')
    await writeFile(join(staging, 'incumbent.bin'), 'world')
    await expect(verifyPegolottiReleaseProof(input, trustRelease)).resolves.toEqual({
      status: 'refused',
      reason: 'artifact-mismatch'
    })
    await writeFile(join(root, 'outside.bin'), 'hello')
    await expect(
      verifyPegolottiReleaseProof(
        { ...input, artifacts: { ...input.artifacts, incumbentFile: '../outside.bin' } },
        trustRelease
      )
    ).resolves.toEqual({ status: 'refused', reason: 'artifact-unavailable' })
  })
})

it('preserves an attested incompatibility and the journal refuses this candidate', async () => {
  await withReleaseFixture(async ({ root, staging }) => {
    const input = signedInput(staging, {
      ...statement,
      recipe: { ...statement.recipe, profileCompatibility: 'failed' }
    })
    const result = await verifyPegolottiReleaseProof(input, trustRelease)
    if (result.status !== 'attested') {
      throw new Error('Fixture signature was not accepted.')
    }
    const journal = new PegolottiLogStore(join(root, 'logs'), request.incidentBuild)
      .maintenanceDelivery
    journal.recordSourceReview(request)
    expect(maintenanceDeliveryStage(journal.recordValidation(request, result.proof))).toBe(
      'rejected'
    )
    expect(() =>
      journal.authorize(request.scope, 'decision', {
        processId: 100,
        instanceId: 'release-before-install',
        profileId: request.scope.profileId
      })
    ).toThrow('La livraison exige un candidat vérifié et une autorisation unique.')
  })
})
