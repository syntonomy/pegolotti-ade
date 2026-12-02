import type { PDFDocumentProxy } from 'pdfjs-dist'
import { AGENT_SESSION_ATTACHMENT_MAX_BYTES } from '../../../../../shared/agent-session/agent-session-attachments'

const maxPageEdge = 2048

function encodePage(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((image) => {
      if (!image?.size || image.size > AGENT_SESSION_ATTACHMENT_MAX_BYTES) {
        reject(new Error('Impossible de joindre l’image de cette page.'))
      } else {
        resolve(image)
      }
    }, 'image/png')
  })
}

export async function renderPdfPageImages(
  pdf: Pick<PDFDocumentProxy, 'numPages' | 'getPage' | 'getPermissions'>,
  pages: readonly number[],
  signal: AbortSignal
): Promise<{ page: number; image: Blob }[]> {
  signal.throwIfAborted()
  if (
    !pages.length ||
    pages.some((page) => !Number.isSafeInteger(page) || page < 1 || page > pdf.numPages)
  ) {
    throw new Error('Les pages sélectionnées ne sont plus disponibles.')
  }
  const { PermissionFlag } = await import('pdfjs-dist')
  const permissions = await pdf.getPermissions()
  signal.throwIfAborted()
  if (permissions && !permissions.has(PermissionFlag.COPY)) {
    throw new Error('Ce PDF interdit la copie. Importe une copie accessible.')
  }
  const images: { page: number; image: Blob }[] = []
  for (const number of pages) {
    const page = await pdf.getPage(number)
    signal.throwIfAborted()
    const size = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({
      scale: Math.min(2, maxPageEdge / Math.max(size.width, size.height))
    })
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.ceil(viewport.width))
    canvas.height = Math.max(1, Math.ceil(viewport.height))
    const rendering = page.render({ canvas, viewport })
    const cancel = () => rendering.cancel()
    signal.addEventListener('abort', cancel, { once: true })
    try {
      await rendering.promise
      signal.throwIfAborted()
      const image = await encodePage(canvas)
      signal.throwIfAborted()
      images.push({ page: number, image })
    } finally {
      signal.removeEventListener('abort', cancel)
      canvas.width = canvas.height = 0
    }
  }
  return images
}
