import { expect, it } from 'vitest'
import { connectorObservedDocumentIssues } from './connector-observed-documents'
import { connectorDocumentCapabilityFixtures } from './connector-observed-documents.test-fixture'

it('holds the declared manual invoice channel to what the portal check observed', () => {
  const { full } = connectorDocumentCapabilityFixtures('https://halalfs.com')
  const observed = {
    prestashop: [{ accountPath: '/compte', historyPath: '/mes-commandes' }],
    invoices: false,
    invoiceChannel: 'links-without-pdf' as const
  }
  const channelIssues = (
    channel?: 'disabled-by-supplier' | 'sent-by-email' | 'links-without-pdf'
  ) =>
    connectorObservedDocumentIssues(
      {
        ...full,
        invoiceImport: {
          mode: 'manual',
          reason: 'Factures envoyées par e-mail.',
          ...(channel && { channel })
        }
      },
      observed
    ).map(({ path }) => path.join('.'))

  expect(channelIssues()).toEqual(['invoiceImport.channel'])
  expect(channelIssues('disabled-by-supplier')).toEqual(['invoiceImport.channel'])
  expect(channelIssues('links-without-pdf')).toEqual([])
  expect(channelIssues('sent-by-email')).toEqual([])
  expect(
    connectorObservedDocumentIssues(
      { ...full, invoiceImport: { mode: 'manual', reason: 'E-mail', channel: 'sent-by-email' } },
      { ...observed, invoiceChannel: 'disabled-by-supplier' }
    ).map(({ path }) => path.join('.'))
  ).toEqual(['invoiceImport.channel'])
})
