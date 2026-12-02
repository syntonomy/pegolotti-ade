import type * as Baileys from '@whiskeysockets/baileys'
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'
import type { SecretStore } from '../../shared/secure-storage/secret-store'
import { writeFileAtomically } from '../filesystem/atomic-file-publication'

type StoredAuth = {
  creds: Baileys.AuthenticationState['creds']
  keys: Record<string, unknown>
}

type AuthCodec = Pick<typeof Baileys, 'BufferJSON' | 'initAuthCreds' | 'proto'>

export function openWhatsAppPersonalAuth(
  path: string,
  secrets: SecretStore,
  { BufferJSON, initAuthCreds, proto }: AuthCodec
): {
  state: Baileys.AuthenticationState
  saveCreds: () => void
  close: () => void
  clear: () => void
} {
  if (secrets.describeSealing?.().kind !== 'os-keychain') {
    throw new Error('Le coffre du système est indisponible pour la session WhatsApp.')
  }

  const stored = readStoredAuth(path, secrets, BufferJSON.reviver)
  const creds = stored?.creds ?? initAuthCreds()
  let keys = new Map(Object.entries(stored?.keys ?? {}))
  let closed = false

  const save = (snapshot: Map<string, unknown>): void => {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    const payload: StoredAuth = { creds, keys: Object.fromEntries(snapshot) }
    const sealed = secrets.encryptString(JSON.stringify(payload, BufferJSON.replacer))
    writeFileAtomically(path, sealed, { mode: 0o600 })
  }

  const close = (): void => {
    closed = true
    keys.clear()
  }

  // The Baileys auth codec used by Hermes also restores protobuf app-state keys.
  const state: Baileys.AuthenticationState = {
    creds,
    keys: {
      get<T extends keyof Baileys.SignalDataTypeMap>(type: T, ids: string[]) {
        const data: Record<string, Baileys.SignalDataTypeMap[T]> = Object.create(null)
        for (const id of ids) {
          const value = keys.get(`${type}:${id}`)
          if (value !== undefined) {
            data[id] = (
              type === 'app-state-sync-key'
                ? proto.Message.AppStateSyncKeyData.fromObject(
                    value as Baileys.proto.Message.IAppStateSyncKeyData
                  )
                : value
            ) as Baileys.SignalDataTypeMap[T]
          }
        }
        return data
      },
      set(data) {
        if (closed) {
          return
        }
        const snapshot = new Map(keys)
        for (const [type, values] of Object.entries(data)) {
          for (const [id, value] of Object.entries(values)) {
            const key = `${type}:${id}`
            if (value === null) {
              snapshot.delete(key)
            } else {
              snapshot.set(key, value)
            }
          }
        }
        save(snapshot)
        keys = snapshot
      }
    }
  }

  return {
    state,
    saveCreds() {
      if (!closed) {
        save(keys)
      }
    },
    close,
    clear() {
      close()
      rmSync(path, { force: true })
    }
  }
}

function readStoredAuth(
  path: string,
  secrets: SecretStore,
  revive: AuthCodec['BufferJSON']['reviver']
): StoredAuth | undefined {
  let sealed: Buffer
  try {
    sealed = readFileSync(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined
    }
    throw error
  }
  const stored = JSON.parse(secrets.decryptString(sealed), revive) as StoredAuth | null
  if (
    typeof stored?.creds?.registered !== 'boolean' ||
    !stored.keys ||
    typeof stored.keys !== 'object' ||
    Array.isArray(stored.keys)
  ) {
    throw new Error('La session WhatsApp enregistrée est illisible.')
  }
  return stored
}
