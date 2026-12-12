import { mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { sortSupplierInvoiceInbox } from './supplier-invoice-inbox'

it('files an emailed HFS invoice under the HFS connector and sets an unknown issuer aside', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pegolotti-invoice-inbox-'))
  try {
    const pdf = (body: string) => Buffer.from(`%PDF-1.7\n% ${body}\n%%EOF\n`)
    await writeFile(join(directory, 'FA-2026-118.pdf'), pdf('hfs'))
    await writeFile(join(directory, 'Scan.pdf'), pdf('other'))
    await writeFile(join(directory, 'Downloading.pdf'), pdf('hfs'))
    const old = new Date('2026-12-01T08:00:00Z')
    await utimes(join(directory, 'FA-2026-118.pdf'), old, old)
    await utimes(join(directory, 'Scan.pdf'), old, old)
    const writing = new Date('2026-12-12T09:59:59Z')
    await utimes(join(directory, 'Downloading.pdf'), writing, writing)
    const texts: Record<string, string> = {
      hfs: 'FACTURE N° FA-2026-118\nN° de commande 42\nService client : compta@halalfs.com\nLe Bistrot de Paris',
      other: 'FACTURE\nBoulangerie Martin\nLe Bistrot de Paris'
    }
    const imported: [string, string][] = []
    const result = await sortSupplierInvoiceInbox({
      directory,
      assertCurrent: () => {},
      failedReads: new Map(),
      now: () => Date.parse('2026-12-12T10:00:00Z'),
      candidates: () => [
        { id: 'connector-a61e74ab29831c67', name: 'HFS', origin: 'https://halalfs.com' },
        {
          id: 'connector-1c42aa11bb22cc33',
          name: 'MyDolceDessert',
          origin: 'https://www.mydolcedessert.fr'
        },
        {
          id: 'connector-7b3c9d0e1f2a3b4c',
          name: 'Primeurs Dupont',
          origin: 'https://commande.primeurs-dupont.fr'
        },
        {
          id: 'connector-d265dd44ee55ff66',
          name: 'Khadispal',
          origin: 'https://khadispal78.easycmd.fr'
        }
      ],
      readText: async (bytes) =>
        texts[Buffer.from(bytes).toString('latin1').split('\n')[1]!.slice(2)]!,
      importInvoice: async (supplierId, invoice) => {
        imported.push([supplierId, invoice.fileName])
      }
    })

    expect(result).toEqual({ imported: 1, toSort: 1, pending: true, failed: 0 })
    expect(imported).toEqual([['connector-a61e74ab29831c67', 'FA-2026-118.pdf']])
    expect(await readdir(join(directory, 'Importées'))).toEqual(['FA-2026-118.pdf'])
    expect(await readdir(join(directory, 'À classer'))).toEqual(['Scan.pdf'])
    expect((await readdir(directory)).sort()).toEqual(['Downloading.pdf', 'Importées', 'À classer'])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it('keeps an invoice the PDF reader could not read in the inbox and files the next one', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pegolotti-invoice-inbox-'))
  try {
    const old = new Date('2026-12-01T08:00:00Z')
    for (const [name, body] of [
      ['A-busy.pdf', 'busy'],
      ['B-hfs.pdf', 'hfs']
    ]) {
      await writeFile(join(directory, name!), Buffer.from(`%PDF-1.7\n% ${body}\n%%EOF\n`))
      await utimes(join(directory, name!), old, old)
    }
    const failedReads = new Map<string, number>()
    const imported: string[] = []
    const result = await sortSupplierInvoiceInbox({
      directory,
      assertCurrent: () => {},
      failedReads,
      now: () => Date.parse('2026-12-12T10:00:00Z'),
      candidates: () => [
        { id: 'connector-a61e74ab29831c67', name: 'HFS', origin: 'https://halalfs.com' }
      ],
      readText: async (bytes) => {
        if (Buffer.from(bytes).toString('latin1').includes('busy')) {
          throw new Error('PDF reading timed out after 120s')
        }
        return 'FACTURE\ncompta@halalfs.com'
      },
      importInvoice: async (_supplierId, invoice) => {
        imported.push(invoice.fileName)
      }
    })

    expect(result).toEqual({ imported: 1, toSort: 0, pending: false, failed: 1 })
    expect(imported).toEqual(['B-hfs.pdf'])
    expect(failedReads.get('A-busy.pdf')).toBe(1)
    expect((await readdir(directory)).sort()).toEqual(['A-busy.pdf', 'Importées', 'À classer'])
    expect(await readdir(join(directory, 'À classer'))).toEqual([])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
