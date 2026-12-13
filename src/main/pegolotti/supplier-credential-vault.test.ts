import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import type { SecretSealing, SecretStore } from '../../shared/secure-storage/secret-store'
import { SupplierCredentialVault } from './supplier-credential-vault'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

function fakeSecrets(sealing: SecretSealing): SecretStore {
  return {
    isEncryptionAvailable: () => sealing.kind === 'os-keychain',
    describeProtectionGap: () => (sealing.kind === 'os-keychain' ? null : 'gap'),
    describeSealing: () => sealing,
    encryptString: (value) => Buffer.from([...Buffer.from(value, 'utf8')].toReversed()),
    decryptString: (cipher) => Buffer.from([...cipher].toReversed()).toString('utf8')
  }
}

function vaultDirectory(): string {
  const root = mkdtempSync(join(tmpdir(), 'supplier-credential-vault-'))
  roots.push(root)
  return join(root, 'pegolotti-credentials')
}

const credential = {
  supplierId: 'connector-a1b2c3',
  origin: 'https://a.example',
  identifier: 'compta@exemple.fr',
  password: 'S3cret-test!'
}

it('saves sealed credentials, reports only the identifier, and forgets them', async () => {
  const directory = vaultDirectory()
  const vault = new SupplierCredentialVault(
    'profile-1',
    directory,
    fakeSecrets({ kind: 'os-keychain' })
  )

  await vault.save(credential)

  expect(await vault.status(credential.supplierId, credential.origin)).toMatchObject({
    saved: true,
    identifier: 'compta@exemple.fr'
  })
  const files = readdirSync(directory)
  expect(files).toHaveLength(1)
  expect(readFileSync(join(directory, files[0]), 'utf8')).not.toContain('S3cret-test!')

  await vault.forget(credential.supplierId)
  expect(await vault.status(credential.supplierId, credential.origin)).toEqual({
    saved: false,
    identifier: null,
    savedAt: null,
    refused: false
  })
})

it('refuses to store credentials without the OS keychain', async () => {
  const directory = vaultDirectory()
  const vault = new SupplierCredentialVault(
    'profile-1',
    directory,
    fakeSecrets({ kind: 'none', reason: 'basic_text' })
  )

  await expect(vault.save(credential)).rejects.toThrow()
  expect(existsSync(directory) ? readdirSync(directory) : []).toEqual([])
})

it('does not return a record saved for another origin', async () => {
  const vault = new SupplierCredentialVault(
    'profile-1',
    vaultDirectory(),
    fakeSecrets({ kind: 'os-keychain' })
  )

  await vault.save(credential)

  expect(await vault.readForSignIn(credential.supplierId, 'https://b.example')).toBeNull()
  expect(await vault.readForSignIn(credential.supplierId, 'https://a.example')).toMatchObject({
    identifier: 'compta@exemple.fr',
    password: 'S3cret-test!'
  })
})

it('stops handing out a password the portal refused until new credentials are saved', async () => {
  const vault = new SupplierCredentialVault(
    'profile-1',
    vaultDirectory(),
    fakeSecrets({ kind: 'os-keychain' })
  )
  await vault.save(credential)

  await (await vault.readForSignIn(credential.supplierId, credential.origin))?.refuse?.()

  expect(await vault.readForSignIn(credential.supplierId, credential.origin)).toBeNull()
  expect(await vault.status(credential.supplierId, credential.origin)).toMatchObject({
    saved: true,
    refused: true
  })
  await vault.save({ ...credential, password: 'N3w-test!' })
  expect(await vault.readForSignIn(credential.supplierId, credential.origin)).toMatchObject({
    identifier: 'compta@exemple.fr',
    password: 'N3w-test!'
  })
})
