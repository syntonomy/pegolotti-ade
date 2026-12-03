import { existsSync, mkdtempSync, readFileSync, rmSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as baileys from '@whiskeysockets/baileys'
import { expect, it } from 'vitest'
import type { SecretStore } from '../../shared/secure-storage/secret-store'
import { openWhatsAppPersonalAuth } from './whatsapp-personal-auth'

it('restores sealed credentials and Signal keys, and stops late writes after disconnect', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'whatsapp-personal-auth-'))
  const path = join(directory, 'session')
  let plaintext = ''
  const secrets: SecretStore = {
    isEncryptionAvailable: () => true,
    describeProtectionGap: () => null,
    describeSealing: () => ({ kind: 'os-keychain' }),
    encryptString(value) {
      plaintext = value
      return Buffer.from('sealed-session')
    },
    decryptString(cipher) {
      expect(cipher.toString()).toBe('sealed-session')
      return plaintext
    }
  }

  try {
    const active = await openWhatsAppPersonalAuth(path, secrets, baileys)
    active.state.creds.registered = true
    active.state.creds.me = { id: '123456:6@s.whatsapp.net' }
    await active.saveCreds()
    await active.state.keys.set({
      session: { peer: Buffer.from([1, 2, 3]) },
      'app-state-sync-key': { sync: { keyData: Buffer.from([4, 5]) } }
    })
    expect(readFileSync(path, 'utf8')).toBe('sealed-session')
    active.close()

    const reloaded = await openWhatsAppPersonalAuth(path, secrets, baileys)
    expect(reloaded.state.creds.me?.id).toBe('123456:6@s.whatsapp.net')
    expect(await reloaded.state.keys.get('session', ['peer'])).toEqual({
      peer: Buffer.from([1, 2, 3])
    })
    const keys = await reloaded.state.keys.get('app-state-sync-key', ['sync'])
    expect(Array.from(keys.sync.keyData ?? [])).toEqual([4, 5])

    await reloaded.clear()
    await active.saveCreds()
    await reloaded.state.keys.set({ session: { peer: Buffer.from([6]) } })
    expect(existsSync(path)).toBe(false)
  } finally {
    rmSync(path, { force: true })
    rmdirSync(directory)
  }
})
