import { createHash } from 'node:crypto'

export function invoiceReconstructionDigest(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex')
}
