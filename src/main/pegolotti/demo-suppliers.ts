import type {
  SupplierAdapter,
  SupplierIdentity,
  SupplierInvoice,
  SupplierPrice
} from './supplier-adapter'

function demoInvoicePdf(supplier: string, invoice: Omit<SupplierInvoice, 'pdf'>): Buffer {
  const supplierLabel = supplier.normalize('NFD').replace(/\p{Diacritic}/gu, '')
  const total =
    invoice.totalCents === null
      ? 'inconnu'
      : `${(invoice.totalCents / 100).toFixed(2).replace('.', ',')} EUR`
  const content = [
    'BT /F1 21 Tf 60 760 Td (Facture de demonstration) Tj',
    `/F1 12 Tf 0 -32 Td (${supplierLabel}) Tj`,
    `0 -24 Td (Facture ${invoice.number} - ${invoice.issuedOn}) Tj`,
    `0 -24 Td (Total TTC : ${total}) Tj`,
    '0 -40 Td (Document fictif produit par Pegolotti ADE.) Tj ET'
  ].join('\n')
  const objects = [
    '<</Type /Catalog /Pages 2 0 R>>',
    '<</Type /Pages /Kids [3 0 R] /Count 1>>',
    '<</Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources <</Font <</F1 4 0 R>>>> /Contents 5 0 R>>',
    '<</Type /Font /Subtype /Type1 /BaseFont /Helvetica>>',
    `<</Length ${Buffer.byteLength(content)}>>\nstream\n${content}\nendstream`
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = objects.map((object, index) => {
    const offset = Buffer.byteLength(pdf)
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
    return `${String(offset).padStart(10, '0')} 00000 n \n`
  })
  const xref = Buffer.byteLength(pdf)
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.join('')}`
  pdf += `trailer\n<</Size 6 /Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(pdf)
}

function demoSupplier(
  identity: SupplierIdentity,
  prices: (Omit<SupplierPrice, 'amountCents'> & { amounts: [number, number, number] })[],
  invoices: Omit<SupplierInvoice, 'pdf'>[]
): SupplierAdapter {
  const documents = invoices.map((invoice) => ({
    ...invoice,
    pdf: demoInvoicePdf(identity.name, invoice)
  }))
  return {
    ...identity,
    async collect(revision) {
      return {
        prices: prices.map(({ amounts, ...price }) => ({
          ...price,
          amountCents: amounts[revision % 3] ?? amounts[0]
        })),
        invoices: documents
      }
    }
  }
}

export const demoSuppliers = [
  demoSupplier(
    {
      id: 'demo-grossiste',
      name: 'Grossiste Démo',
      description: 'Épicerie, surgelés et boissons · données simulées'
    },
    [
      {
        reference: 'GRO-1001',
        name: 'Frites surgelées',
        unit: 'Sac de 10 kg',
        amounts: [1890, 1950, 1860]
      },
      {
        reference: 'GRO-2001',
        name: 'Eau plate',
        unit: 'Carton de 24 × 50 cl',
        amounts: [475, 450, 450]
      },
      {
        reference: 'GRO-3001',
        name: 'Huile de tournesol',
        unit: 'Bidon de 5 L',
        amounts: [1290, 1290, 1345]
      }
    ],
    [
      {
        id: 'grossiste-001',
        number: 'GRO-2026-001',
        issuedOn: '2026-10-08',
        totalCents: 7632,
        currency: 'EUR'
      },
      {
        id: 'grossiste-002',
        number: 'GRO-2026-002',
        issuedOn: '2026-10-15',
        totalCents: 11651,
        currency: 'EUR'
      }
    ]
  ),
  demoSupplier(
    {
      id: 'demo-marche',
      name: 'Marché Démo',
      description: 'Fruits et légumes · données simulées'
    },
    [
      {
        reference: 'MAR-1001',
        name: 'Tomates grappes',
        unit: 'Cagette de 5 kg',
        amounts: [1180, 1090, 1210]
      },
      {
        reference: 'MAR-2001',
        name: 'Oignons jaunes',
        unit: 'Sac de 10 kg',
        amounts: [1340, 1390, 1390]
      },
      {
        reference: 'MAR-3001',
        name: 'Mélange de jeunes pousses',
        unit: 'Barquette de 500 g',
        amounts: [460, 460, 440]
      }
    ],
    [
      {
        id: 'marche-001',
        number: 'MAR-2026-001',
        issuedOn: '2026-10-14',
        totalCents: 3903,
        currency: 'EUR'
      }
    ]
  )
]
