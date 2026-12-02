export type PdfTextWorkerRequest = { id: number; data: Uint8Array }
export type PdfTextReading = { text: string; pages: number; textPageCount: number }
export type PdfTextFailureReason = 'password-required' | 'invalid-pdf' | 'read-failed'
export type PdfTextWorkerResponse =
  | ({ id: number; ok: true } & PdfTextReading)
  | { id: number; ok: false; error: string; reason: PdfTextFailureReason }

export function pdfTextFailureReason(error: unknown): PdfTextFailureReason {
  if (error instanceof Error) {
    if (error.name === 'PasswordException') {
      return 'password-required'
    }
    if (error.name === 'InvalidPDFException') {
      return 'invalid-pdf'
    }
  }
  return 'read-failed'
}
