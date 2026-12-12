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
      hfs: 'FACTURE N° FA-2026-118\nService client : compta@halalfs.com\nLe Bistrot de Paris',
      other: 'FACTURE\nBoulangerie Martin\nLe Bistrot de Paris'
    }
    const imported: [string, string][] = []
    const result = await sortSupplierInvoiceInbox({
      directory,
      assertCurrent: () => {},
      now: () => Date.parse('2026-12-12T10:00:00Z'),
      candidates: () => [
        { id: 'connector-a61e74ab29831c67', name: 'HFS', origin: 'https://halalfs.com' },
        {
          id: 'connector-1c42aa11bb22cc33',
          name: 'MyDolceDessert',
          origin: 'https://www.mydolcedessert.fr'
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

    expect(result).toEqual({ imported: 1, toSort: 1, pending: true })
    expect(imported).toEqual([['connector-a61e74ab29831c67', 'FA-2026-118.pdf']])
    expect(await readdir(join(directory, 'Importées'))).toEqual(['FA-2026-118.pdf'])
    expect(await readdir(join(directory, 'À classer'))).toEqual(['Scan.pdf'])
    expect((await readdir(directory)).sort()).toEqual(['Downloading.pdf', 'Importées', 'À classer'])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
