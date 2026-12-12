export const PEGOLOTTI_STORAGE_TIMEOUT =
  'Le stockage Pegolotti n’a pas répondu. Une écriture peut avoir été enregistrée ; relis les données avant de recommencer.'
export const PEGOLOTTI_STORAGE_STOPPED = 'Le stockage Pegolotti s’est arrêté'
export const PEGOLOTTI_STORAGE_CRASH_LOOP = 'Le stockage Pegolotti ne peut pas redémarrer.'

/**
 * The storage worker could not answer. `busy` may succeed later; `unconfirmed-write` may already be
 * saved; `crash-loop` means the worker died twice in a row on this burst of requests.
 */
export class PegolottiStorageUnavailable extends Error {
  readonly kind: 'busy' | 'unconfirmed-write' | 'crash-loop'

  constructor(cause: unknown, mutates = false) {
    const message = cause instanceof Error ? cause.message : String(cause)
    super(message, { cause })
    this.name = 'PegolottiStorageUnavailable'
    this.kind =
      message === PEGOLOTTI_STORAGE_CRASH_LOOP
        ? 'crash-loop'
        : mutates &&
            (message === PEGOLOTTI_STORAGE_TIMEOUT || message.startsWith(PEGOLOTTI_STORAGE_STOPPED))
          ? 'unconfirmed-write'
          : 'busy'
  }
}
