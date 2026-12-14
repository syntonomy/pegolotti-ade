import type { PegolottiInvoiceLayout } from '../../shared/pegolotti-connector-invoice-layout'

export const fold = (value: string) =>
  value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[’‘`]/gu, "'")
    .toLowerCase()
export const key = (value: string) => fold(value).replace(/[^\p{L}\p{N}]/gu, '')
export const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
// Older report templates print each bold label twice back to back.
export const repeatable = (pattern: string) => String.raw`(?:${pattern}\s*:?\s*)?${pattern}`
export const undoubled = (value: string) => {
  const half = value.slice(0, value.length / 2)
  return value.length % 2 === 0 && value === half.repeat(2) ? half : value
}

export function labelPattern(labels: readonly string[], tail: string): RegExp {
  const alternatives = labels
    .map((label) =>
      repeatable(
        fold(label)
          .trim()
          .split(/\s+/u)
          .map(escape)
          .join(String.raw`\s*`)
      )
    )
    .toSorted((a, b) => b.length - a.length)
  return new RegExp(`^(?:${alternatives.join('|')})(?![\\p{L}\\p{N}])${tail}`, 'u')
}

/** Whether two words differ by at most one substitution, insertion or deletion. */
function oneEditApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) {
    return false
  }
  let start = 0
  while (start < a.length && a[start] === b[start]) {
    start += 1
  }
  const [long, short] = a.length >= b.length ? [a, b] : [b, a]
  const skip = long.length === short.length ? 1 : 0
  return long.slice(start + 1) === short.slice(start + skip)
}

const typoTolerantLength = 7

/**
 * Whether a line names the issuer, its words in any order. One long word of a multi-word name
 * may carry a single typo, as older report templates print it.
 */
export function namesIssuer(issuer: PegolottiInvoiceLayout['issuer']): (line: string) => boolean {
  const names = [issuer].flat().map((name) => ({
    whole: key(name),
    words: fold(name)
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean)
  }))
  return (line) => {
    const words = new Set(fold(line).split(/[^\p{L}\p{N}]+/u))
    return names.some((name) => {
      if (key(line).includes(name.whole)) {
        return true
      }
      const missing = name.words.filter((word) => !words.has(word))
      const typo = missing[0]
      return (
        !missing.length ||
        (missing.length === 1 &&
          name.words.length >= 2 &&
          typo !== undefined &&
          typo.length >= typoTolerantLength &&
          [...words].some((word) => word !== typo && oneEditApart(word, typo)))
      )
    })
  }
}

/** Returns the original text printed after a label matched without case, accents or spacing. */
export function afterLabel(line: string, pattern: RegExp): string | null {
  let folded = ''
  const origin: number[] = []
  for (let index = 0; index < line.length; index += 1) {
    const part = fold(line[index]!)
    origin.push(...Array.from({ length: part.length }, () => index))
    folded += part
  }
  origin.push(line.length)
  const match = pattern.exec(folded)
  return match ? line.slice(origin[match[0].length]).trim() : null
}
