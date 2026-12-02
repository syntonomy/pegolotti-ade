// A PDF's text, extracted here so the file never goes to another service. Loaded only when a PDF
// is read, since the PDF reader is large.
import type { PdfTextReading } from './google-pdf-text-worker-protocol'

/** Each page's text, pages separated by a marked line. */
export async function pdfText(data: Uint8Array): Promise<PdfTextReading> {
  // The reader runs its worker in this thread when the worker's module is already loaded.
  if (!Reflect.has(globalThis, 'pdfjsWorker')) {
    Reflect.set(globalThis, 'pdfjsWorker', await import('pdfjs-dist/legacy/build/pdf.worker.mjs'))
  }
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const task = pdfjs.getDocument({
    data,
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: 0
  })
  try {
    const doc = await task.promise
    const pages: string[] = []
    let textPageCount = 0
    for (let number = 1; number <= doc.numPages; number++) {
      const page = await doc.getPage(number)
      const content = await page.getTextContent()
      const line = content.items
        .map((item) => ('str' in item ? `${item.str}${item.hasEOL ? '\n' : ''}` : ''))
        .join('')
        .trim()
      if (line) {
        textPageCount++
      }
      pages.push(`--- page ${number} ---\n${line}`)
    }
    return { text: pages.join('\n\n'), pages: doc.numPages, textPageCount }
  } finally {
    await task.destroy().catch(() => {})
  }
}
