import { SupplierPortalContextError } from './supplier-failure-log'
import { supplierScriptText } from './supplier-portal-observation-data'

export type ConnectorTextRead = { offset?: number; length?: number; search?: string }

const defaultSlice = 24 * 1024
const maximumSlice = 64 * 1024

/** A window of a large text, or where a searched text occurs in it; nothing caps the total. */
export function sliceConnectorText(source: string, read: ConnectorTextRead = {}) {
  const offset = read.offset ?? 0
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > source.length) {
    throw new SupplierPortalContextError(
      `Le point de reprise est invalide : ce contenu fait ${source.length} caractères.`
    )
  }
  if (read.search) {
    const haystack = source.toLowerCase()
    const needle = read.search.toLowerCase()
    const matches: { offset: number; extrait: string }[] = []
    let at = haystack.indexOf(needle, offset)
    while (at !== -1 && matches.length < 20) {
      matches.push({
        offset: at,
        extrait: supplierScriptText(source.slice(Math.max(0, at - 120), at + needle.length + 120))
      })
      at = haystack.indexOf(needle, at + needle.length)
    }
    return { total: source.length, matches, ...(at !== -1 && { nextOffset: at }) }
  }
  const end = Math.min(
    source.length,
    offset + Math.min(maximumSlice, Math.max(1, read.length ?? defaultSlice))
  )
  return {
    total: source.length,
    source: supplierScriptText(source.slice(offset, end)),
    offset,
    nextOffset: end < source.length ? end : null,
    truncated: end < source.length
  }
}
