import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { SecretStore } from '../../shared/secure-storage/secret-store'
import { SupplierCredentialVault } from './supplier-credential-vault'
import {
  readSupplierCredentialConsent,
  rememberSupplierSignIn,
  type SupplierCredentialConsentAnswer
} from './supplier-credential-remembering'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true })
  }
})

const target = {
  supplierId: 'connector-0123456789abcdef',
  origin: 'https://shop.example',
  signIn: { identifier: 'chef@resto.test', password: 'pâss' }
}

async function vault(sealing: 'os-keychain' | 'none' = 'os-keychain') {
  const root = await mkdtemp(join(tmpdir(), 'supplier-credential-remembering-'))
  roots.push(root)
  const secrets: SecretStore = {
    isEncryptionAvailable: () => sealing === 'os-keychain',
    describeProtectionGap: () => null,
    describeSealing: () =>
      sealing === 'os-keychain' ? { kind: 'os-keychain' } : { kind: 'none', reason: 'test' },
    encryptString: (value) => Buffer.from([...Buffer.from(value, 'utf8')].toReversed()),
    decryptString: (cipher) => Buffer.from([...cipher].toReversed()).toString('utf8')
  }
  const directory = join(root, 'pegolotti-credentials')
  return { directory, vault: new SupplierCredentialVault('profile-1', directory, secrets) }
}

function remember(
  store: Awaited<ReturnType<typeof vault>>,
  consent: SupplierCredentialConsentAnswer,
  offer = vi.fn()
) {
  return rememberSupplierSignIn(target, {
    vault: store.vault,
    consent: () => consent,
    isCurrent: () => true,
    offer
  })
}

it('offers the first sign-in of an unanswered profile without storing it', async () => {
  const store = await vault()
  const offer = vi.fn()

  await expect(remember(store, null, offer)).resolves.toBe('offered')

  expect(offer).toHaveBeenCalledTimes(1)
  await expect(readdir(store.directory)).rejects.toMatchObject({ code: 'ENOENT' })
})

it('stores a verified sign-in once consent was granted', async () => {
  const store = await vault()

  await expect(remember(store, 'granted')).resolves.toBe('saved')
  await expect(remember(store, 'granted')).resolves.toBe('unchanged')

  await expect(
    store.vault.readForSignIn('connector-0123456789abcdef', 'https://shop.example')
  ).resolves.toMatchObject({ identifier: 'chef@resto.test', password: 'pâss' })
})

it('drops the sign-in after a decline or without the system keychain', async () => {
  const declined = await vault()
  const weak = await vault('none')

  await expect(remember(declined, 'declined')).resolves.toBe('declined')
  await expect(remember(weak, 'granted')).resolves.toBe('unavailable')

  await expect(readdir(declined.directory)).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(readdir(weak.directory)).rejects.toMatchObject({ code: 'ENOENT' })
})

it('reads a decline as an answer, so the question is not asked again', () => {
  expect(
    readSupplierCredentialConsent({ version: 1, declinedAt: '2026-12-01T00:00:00.000Z' })
  ).toBe('declined')
  expect(readSupplierCredentialConsent({ version: 1, grantedAt: '2026-12-01T00:00:00.000Z' })).toBe(
    'granted'
  )
  expect(readSupplierCredentialConsent(undefined)).toBeNull()
})
