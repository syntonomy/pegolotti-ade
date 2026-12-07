import * as z from 'zod'

const irreversible =
  /(?:checkout|payment|placeorder|submitorder|confirmorder|validateorder|createorder|purchase|paynow|chargecard)/i
export const connectorProgramWriteSchema = z.strictObject({
  path: z.string().max(2000),
  encoding: z.enum(['form', 'json']),
  body: z.json().refine((value) => {
    const pending = [{ value, depth: 0 }]
    let count = 0
    while (pending.length) {
      const item = pending.pop()!
      if (++count > 2000 || item.depth > 12) {
        return false
      }
      if (
        typeof item.value === 'string' &&
        irreversible.test(item.value.replace(/[^A-Za-z]/g, ''))
      ) {
        return false
      }
      if (item.value && typeof item.value === 'object') {
        for (const [key, child] of Object.entries(item.value)) {
          if (
            ['__proto__', 'prototype', 'constructor'].includes(key) ||
            irreversible.test(key.replace(/[^A-Za-z]/g, ''))
          ) {
            return false
          }
          pending.push({ value: child, depth: item.depth + 1 })
        }
      }
    }
    return Buffer.byteLength(JSON.stringify(value)) <= 64 * 1024
  })
})

export function connectorProgramForm(body: unknown): URLSearchParams {
  const fields = z
    .record(
      z.string().max(128),
      z.union([z.string().max(64000), z.number(), z.boolean(), z.null()])
    )
    .parse(body)
  return new URLSearchParams(
    Object.entries(fields).map(([key, value]) => [key, String(value ?? '')])
  )
}
