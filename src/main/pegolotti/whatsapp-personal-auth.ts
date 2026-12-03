import type * as Baileys from '@whiskeysockets/baileys'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { SecretStore } from '../../shared/secure-storage/secret-store'
import { writeFileAtomicallyAsync } from '../filesystem/atomic-file-publication'

type StoredAuth = {
  creds: Baileys.AuthenticationState['creds']
  keys: Record<string, unknown>
}

type AuthCodec = Pick<typeof Baileys, 'BufferJSON' | 'initAuthCreds' | 'proto'>

export async function openWhatsAppPersonalAuth(
  path: string,
  secrets: SecretStore,
  { BufferJSON, initAuthCreds, proto }: AuthCodec
): Promise<{
  state: Baileys.AuthenticationState
  saveCreds: () => Promise<void>
  close: () => void
  clear: () => Promise<void>
}> {
  if (secrets.describeSealing?.().kind !== 'os-keychain') {
    throw new Error('Le coffre du système est indisponible pour la session WhatsApp.')
  }

  const stored = await readStoredAuth(path, secrets, BufferJSON.reviver)
  const creds = stored?.creds ?? initAuthCreds()
  let keys = new Map(Object.entries(stored?.keys ?? {}))
  let closed = false

  let writes = Promise.resolve()
  const save = (nextKeys: () => Map<string, unknown>): Promise<void> => {
    const saving = writes.then(async () => {
      if (closed) {
        return
      }
      const snapshot = nextKeys()
      const payload: StoredAuth = { creds, keys: Object.fromEntries(snapshot) }
      const sealed = secrets.encryptString(JSON.stringify(payload, BufferJSON.replacer))
      await mkdir(dirname(path), { recursive: true, mode: 0o700 })
      await writeFileAtomicallyAsync(path, sealed, {
        mode: 0o600,
        assertCurrent: () => {
          if (closed) {
            throw new Error('La session WhatsApp a été fermée.')
          }
        }
      })
      if (!closed) {
        keys = snapshot
      }
    })
    writes = saving.catch(() => undefined)
    return saving
  }

  const close = (): void => {
    closed = true
    keys.clear()
  }

  // The Baileys auth codec used by Hermes also restores protobuf app-state keys.
  const state: Baileys.AuthenticationState = {
    creds,
    keys: {
      async get<T extends keyof Baileys.SignalDataTypeMap>(type: T, ids: string[]) {
        await writes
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
      async set(data) {
        await save(() => {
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
          return snapshot
        })
      }
    }
  }

  return {
    state,
    saveCreds: () => save(() => keys),
    close,
    async clear() {
      close()
      await writes
      await rm(path, { force: true })
    }
  }
}

async function readStoredAuth(
  path: string,
  secrets: SecretStore,
  revive: AuthCodec['BufferJSON']['reviver']
): Promise<StoredAuth | undefined> {
  let sealed: Buffer
  try {
    sealed = await readFile(path)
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
