import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as z from 'zod'
import { isPortalCaptureReader, type PortalCaptureReader } from './portal-capture-readers'

export const portalCaptureDirectory = join(__dirname, 'captures')

export const portalCaptureSchema = z.strictObject({
  supplier: z.string().min(1),
  platform: z.enum(['prestashop', 'easycmd', 'odoo']),
  reader: z.custom<PortalCaptureReader>(isPortalCaptureReader),
  url: z.url({ protocol: /^https$/ }),
  recordedOn: z.iso.date(),
  html: z.string().regex(/^[a-z0-9-]+\.html$/),
  expected: z.unknown()
})

export type PortalCapture = z.infer<typeof portalCaptureSchema> & {
  id: string
  description: string
  page: string
}

/** Every committed capture: `<id>.json` describes `<id>.html` and what its reader returned. */
export function readPortalCaptures(directory = portalCaptureDirectory): PortalCapture[] {
  if (!existsSync(directory)) {
    return []
  }
  return readdirSync(directory)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => {
      const description = readFileSync(join(directory, name), 'utf8')
      const capture = portalCaptureSchema.parse(JSON.parse(description))
      return {
        ...capture,
        id: name.slice(0, -'.json'.length),
        description,
        page: readFileSync(join(directory, capture.html), 'utf8')
      }
    })
}
