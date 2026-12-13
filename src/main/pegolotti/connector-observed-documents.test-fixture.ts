import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'

export function connectorDocumentCapabilityFixtures(origin: string) {
  const full = pegolottiDeclarativeSupplierManifestSchema.parse({
    version: 1,
    name: 'Fournisseur fictif',
    origin,
    loginPath: '/connexion',
    orderSource: 'portal',
    prestashopDocuments: true,
    invoiceImport: { mode: 'portal' },
    routes: {
      account: '/compte',
      catalogue: '/catalogue',
      orders: '/mes-commandes',
      cart: '/panier',
      cartMutation: '/panier'
    }
  })
  const catalogueOnly = pegolottiDeclarativeSupplierManifestSchema.parse({
    version: 1,
    name: 'Fournisseur fictif',
    origin,
    loginPath: '/connexion',
    mode: 'catalogue-read-only',
    catalogueCoverage: 'partial',
    orderSource: 'invoice',
    invoiceImport: { mode: 'manual', reason: 'Seul le catalogue a été adapté.' },
    checkout: { state: 'unavailable', reason: 'Paiement non vérifié.' },
    routes: { account: '/compte', catalogue: '/catalogue' },
    recipe: {
      account: { id: 'fixture-account', authenticated: true },
      catalogueFirst: {
        products: [{ id: 'rice-5', name: 'Riz basmati', amountCents: 2100, taxBasis: 'HT' }],
        nextCursor: null
      }
    }
  })
  return { full, catalogueOnly }
}
