import { createHash } from 'node:crypto'
import { basename, extname } from 'node:path'
import {
  MAX_DECLARED_COMMERCIAL_TEXT_LENGTH,
  type PegolottiCommercialContractImportFailure,
  type PegolottiCommercialContractSource
} from '../../shared/pegolotti-declared-commercial-conditions'
import {
  NodeFileReadTooLargeError,
  readNodeFileWithinLimit
} from '../../shared/file-content/node-bounded-file-reader'
import { PdfTextExtractionError, pdfTextViaWorker } from '../google/google-pdf-text-client'

const maxBytes = 10 * 1024 * 1024

export async function readCommercialContractText(
  path: string
): Promise<
  | { status: PegolottiCommercialContractImportFailure }
  | { status: 'read'; text: string; source: PegolottiCommercialContractSource }
> {
  const extension = extname(path).toLowerCase()
  if (extension !== '.pdf' && extension !== '.txt') {
    return { status: 'unreadable' }
  }
  try {
    const { buffer } = await readNodeFileWithinLimit(path, maxBytes, { regularFileOnly: true })
    if (extension === '.pdf' && buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
      return { status: 'unreadable' }
    }
    const pdf = extension === '.pdf' ? await pdfTextViaWorker(new Uint8Array(buffer)) : undefined
    const text = (pdf?.text ?? new TextDecoder('utf-8', { fatal: true }).decode(buffer)).trim()
    if (!text || (pdf && pdf.textPageCount === 0)) {
      return { status: 'text-missing' }
    }
    if (text.length > MAX_DECLARED_COMMERCIAL_TEXT_LENGTH) {
      return { status: 'too-large' }
    }
    if (text.includes('\0')) {
      return { status: 'unreadable' }
    }
    return {
      status: 'read',
      text,
      source: {
        kind: 'contract',
        fileName: basename(path).replace(/[\r\n]/g, ' '),
        sha256: createHash('sha256').update(buffer).digest('hex'),
        importedAt: new Date().toISOString(),
        edited: false,
        ...(pdf && { pages: pdf.pages, textPageCount: pdf.textPageCount })
      }
    }
  } catch (error) {
    if (error instanceof NodeFileReadTooLargeError) {
      return { status: 'too-large' }
    }
    if (error instanceof PdfTextExtractionError && error.reason === 'password-required') {
      return { status: 'password-required' }
    }
    return { status: 'unreadable' }
  }
}
