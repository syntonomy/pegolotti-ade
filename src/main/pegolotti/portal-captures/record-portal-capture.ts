/**
 * Adds a real supplier page to the replayed captures, anonymized first.
 * pnpm exec tsx src/main/pegolotti/portal-captures/record-portal-capture.ts \
 *   --page saved.html --url https://shop/historique-commandes --reader prestashop-order-history \
 *   --supplier MyDolceDessert --id mydolcedessert-order-history --mask "Restaurant name" --mask "Owner"
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import {
  anonymizePortalCapture,
  portalCaptureLeaks,
  portalCaptureLink,
  portalCaptureRecordLeaks
} from './portal-capture-anonymization'
import { portalCaptureDirectory, portalCaptureSchema } from './portal-capture-catalog'
import { isPortalCaptureReader, readPortalCapture } from './portal-capture-readers'

const platforms = ['prestashop', 'easycmd', 'odoo'] as const

function recordPortalCapture(): void {
  const { values } = parseArgs({
    options: {
      page: { type: 'string' },
      url: { type: 'string' },
      reader: { type: 'string' },
      supplier: { type: 'string' },
      id: { type: 'string' },
      mask: { type: 'string', multiple: true }
    }
  })
  const { page, reader, supplier, id } = values
  const url = values.url && portalCaptureLink(values.url, values.mask ?? [])
  if (!page || !url || !supplier || !id || !/^[a-z0-9-]+$/.test(id)) {
    throw new Error('--page, an https --url, --supplier and a lowercase --id are required.')
  }
  if (!isPortalCaptureReader(reader)) {
    throw new Error('--reader must name one of the portal capture readers.')
  }
  const html = anonymizePortalCapture(readFileSync(page, 'utf8'), values.mask ?? [])
  const leaks = portalCaptureLeaks(html)
  if (leaks.length) {
    throw new Error(`The anonymized page still exposes: ${leaks.join(', ')}.`)
  }
  const platform = platforms.find((name) => reader.startsWith(`${name}-`))
  const capture = portalCaptureSchema.parse({
    supplier,
    platform,
    reader,
    url,
    recordedOn: new Date().toISOString().slice(0, 10),
    html: `${id}.html`,
    expected: readPortalCapture(reader, html, url)
  })
  const description = `${JSON.stringify(capture, null, 2)}\n`
  const recordLeaks = portalCaptureRecordLeaks(description)
  if (recordLeaks.length) {
    throw new Error(`The url or the reading still exposes: ${recordLeaks.join(', ')}.`)
  }
  mkdirSync(portalCaptureDirectory, { recursive: true })
  writeFileSync(join(portalCaptureDirectory, capture.html), html)
  writeFileSync(join(portalCaptureDirectory, `${id}.json`), description)
  process.stdout.write(
    `Recorded ${id}. Review ${capture.html} for names, addresses and customer numbers, and check the expected reading before committing.\n`
  )
}

recordPortalCapture()
