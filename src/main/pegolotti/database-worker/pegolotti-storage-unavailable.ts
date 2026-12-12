/** The storage worker could not answer (busy, timed out, restarting or stopped): the request may succeed later. */
export class PegolottiStorageUnavailable extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause })
    this.name = 'PegolottiStorageUnavailable'
  }
}
