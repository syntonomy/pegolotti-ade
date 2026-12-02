import { decodeBase64Bytes } from '@/lib/base64-bytes'
import {
  PEGOLOTTI_MOBILE_PDF_CHUNK_BYTES,
  PegolottiMobileInvoicePdfChunkSchema
} from '../../../../shared/pegolotti-mobile'
import type { WebRuntimeClient } from '../runtime/client/web-runtime-client'
import type { PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import { callPegolottiWeb } from './pegolotti-web-rpc'

export async function downloadSupplierInvoice(
  client: WebRuntimeClient,
  supplierId: PegolottiLiveSupplierId,
  invoiceId: string,
  signal: AbortSignal
): Promise<{ pdf: Blob; filename: string }> {
  const parts: Uint8Array<ArrayBuffer>[] = []
  let offset = 0
  let metadata: { filename: string; byteLength: number } | undefined
  for (;;) {
    const chunk = PegolottiMobileInvoicePdfChunkSchema.parse(
      await callPegolottiWeb(
        client,
        'pegolotti.web.supplier.invoicePdf',
        { supplierId, invoiceId, offset },
        signal
      )
    )
    metadata ??= { filename: chunk.filename, byteLength: chunk.byteLength }
    const bytes = decodeBase64Bytes(chunk.data)
    const end = offset + Math.min(PEGOLOTTI_MOBILE_PDF_CHUNK_BYTES, metadata.byteLength - offset)
    if (
      chunk.offset !== offset ||
      chunk.filename !== metadata.filename ||
      chunk.byteLength !== metadata.byteLength ||
      bytes.length !== end - offset ||
      chunk.nextOffset !== (end < metadata.byteLength ? end : null)
    ) {
      throw new Error('Le téléchargement de cette facture est incomplet.')
    }
    parts.push(bytes)
    if (chunk.nextOffset === null) {
      return { pdf: new Blob(parts, { type: 'application/pdf' }), filename: metadata.filename }
    }
    offset = chunk.nextOffset
  }
}
