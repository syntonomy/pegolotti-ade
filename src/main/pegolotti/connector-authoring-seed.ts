import { createHash } from 'node:crypto'
import * as z from 'zod'
import {
  PEGOLOTTI_CONNECTOR_ADAPTER_RECIPE,
  PEGOLOTTI_CONNECTOR_CHECKOUT_RECIPE
} from '../../shared/pegolotti-connector-checklist'
import { pegolottiConnectorManifestSchema } from '../../shared/pegolotti-connector-manifest'

const origin = 'https://grossiste.example.com'
const name = 'Grossiste de recette'

const declarativeExample = pegolottiConnectorManifestSchema.parse({
  version: 1,
  name,
  origin,
  loginPath: '/compte',
  routes: {
    account: '/api/me',
    catalogue: '/api/catalogue',
    orders: '/api/orders',
    cart: '/api/cart',
    cartMutation: '/api/cart/lines'
  },
  invoiceImport: { mode: 'manual', reason: 'Ce portail n’offre pas d’espace factures.' },
  orderSource: 'portal',
  promotions: { mode: 'unavailable', reason: 'Le catalogue ne publie pas cet indicateur.' },
  portalPreview: { kind: 'unsupported', reason: 'Le compte ne figure pas sur la page boutique.' }
})

const odooExample = pegolottiConnectorManifestSchema.parse({
  version: 2,
  protocol: 'odoo-website-sale',
  name,
  origin,
  orderSource: 'invoice',
  invoiceIssuer: name,
  portalPreview: { kind: 'odoo' },
  routes: {
    account: '/my/home',
    login: '/web/login',
    catalogue: '/shop',
    invoices: '/my/invoices',
    cart: '/shop/cart',
    cartAdd: '/shop/cart/add',
    cartUpdate: '/shop/cart/update',
    variant: '/website_sale/get_combination_info'
  }
})

const prestaShopReadOnlyExample = pegolottiConnectorManifestSchema.parse({
  version: 1,
  name,
  origin,
  loginPath: '/compte',
  mode: 'catalogue-read-only',
  catalogueCoverage: 'complete',
  routes: { account: '/compte', catalogue: '/3-categorie-exemple' },
  prestashopAccount: true,
  prestashopCatalogue: { indexPath: '/', categoryPaths: ['/3-categorie-exemple'] },
  queryParameters: { catalogueCursor: 'page' },
  invoiceImport: { mode: 'manual', reason: 'Seule la lecture du catalogue est vérifiée.' },
  orderSource: 'invoice',
  checkout: { state: 'unavailable', reason: 'Aucun parcours de commande vérifié.' },
  portalPreview: { kind: 'unsupported', reason: 'Seule la lecture du catalogue est vérifiée.' },
  htmlDom: { catalogue: true },
  responses: {
    catalogue: {
      kind: 'record',
      fields: {
        products: {
          kind: 'list',
          selector: { tag: 'article' },
          item: {
            kind: 'record',
            fields: {
              id: { kind: 'element', take: 'attribute', attribute: 'data-id' },
              name: { kind: 'element', take: 'attribute', attribute: 'data-name' },
              amountCents: {
                kind: 'element',
                take: 'attribute',
                attribute: 'data-cents',
                convert: 'number'
              },
              taxBasis: { kind: 'literal', value: 'HT' }
            }
          }
        },
        nextCursor: { kind: 'literal', value: null }
      }
    }
  },
  recipe: {
    catalogueFirst:
      '<body id="category"><script>var prestashop = {"customer":{"is_logged":true,"email":"recipe@merchant.invalid"}};</script><article data-id="rice-5" data-name="Riz basmati" data-cents="2100"></article><a rel="next" href="?page=2">Suivante</a></body>',
    catalogueNext:
      '<body id="category"><script>var prestashop = {"customer":{"is_logged":true,"email":"recipe@merchant.invalid"}};</script><article data-id="rice-10" data-name="Riz basmati" data-cents="3900"></article></body>'
  }
})

function document(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`
}

export function connectorAuthoringSeed(profileId: string): Readonly<Record<string, string>> {
  return {
    'pegolotti-connector-project.json': document({
      contractVersion: 1,
      profile: createHash('sha256').update(profileId).digest('hex')
    }),
    'connector.schema.json': document(z.toJSONSchema(pegolottiConnectorManifestSchema)),
    'connector-json.example.json': document(declarativeExample),
    'connector-odoo.example.json': document(odooExample),
    'connector-prestashop-readonly.example.json': document(prestaShopReadOnlyExample),
    'AGENTS.md': `# Connecteurs Pegolotti\n\nTravaille dans la copie Git de la tâche. Livre le manifeste JSON au chemin demandé dans \`connectors/\`. Ce dépôt fournit le schéma et des exemples fictifs. Le moteur Pegolotti vérifie la livraison à l’activation.\n\nAdapte chaque route et chaque champ aux faits vérifiés sur le portail demandé. Ajoute une projection et des réponses fictives lorsque le format observé diffère du format standard. Les cookies et les identifiants restent dans le navigateur du fournisseur.\n\n${PEGOLOTTI_CONNECTOR_ADAPTER_RECIPE}\n\n${PEGOLOTTI_CONNECTOR_CHECKOUT_RECIPE}\n`
  }
}
