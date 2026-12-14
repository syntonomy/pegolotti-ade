import type * as z from 'zod'
import type { ConnectorProjection, ConnectorResponseRole } from './pegolotti-connector-projection'
import type { PegolottiConnectorRecipeSamples } from './pegolotti-connector-recipe-samples'
import type { ConnectorProgramRole } from './pegolotti-connector-program'

type Manifest = {
  mode?: 'catalogue-read-only'
  catalogueCoverage?: 'partial' | 'complete'
  loginPath: string
  routes: {
    account: string
    catalogue: string
    orders?: string
    cart?: string
    cartMutation?: string
  }
  renderedNetwork?: { account?: { responsePath: string }; catalogue?: { responsePath: string } }
  invoiceImport?: { mode: 'portal' | 'manual' }
  orderSource: 'portal' | 'invoice'
  checkout?: { state: 'supported' | 'unavailable' | 'unverified' }
  recipe?: PegolottiConnectorRecipeSamples
  responses?: Partial<Record<ConnectorResponseRole, ConnectorProjection>>
  htmlDom?: Partial<Record<ConnectorResponseRole, true>>
  htmlJson?: Partial<Record<ConnectorResponseRole, string>>
  queryParameters?: { catalogueCursor?: string; invoiceId?: string }
  promotions?: { mode: 'catalogue' | 'unavailable' }
  dispatchOffer?: unknown
  cartVariants?: unknown
  cartWrites?: unknown
  prestashopDocuments?: true
  prestashopAccount?: true
  prestashopCatalogue?: { indexPath: string; categoryPaths: string[] }
  prestashopCart?: true
  programs?: Partial<Record<ConnectorProgramRole, unknown>>
}

function readField(projection: ConnectorProjection | undefined): boolean {
  return Boolean(
    projection &&
    (projection.kind === 'get' ||
      (projection.kind === 'element' && projection.take !== 'exists')) &&
    projection.values === undefined &&
    projection.fallback === undefined
  )
}

export function validateConnectorReadOnlyCatalogueProjection(
  manifest: Pick<Manifest, 'responses'>,
  context: z.RefinementCtx
): void {
  const catalogue = manifest.responses?.catalogue
  if (!catalogue || readField(catalogue)) {
    return
  }
  const products = catalogue.kind === 'record' ? catalogue.fields.products : undefined
  if (products && readField(products)) {
    return
  }
  const item = products?.kind === 'list' ? products.item : undefined
  if (item && readField(item)) {
    return
  }
  if (
    item?.kind !== 'record' ||
    !['id', 'name', 'amountCents'].every((field) => readField(item.fields[field]))
  ) {
    context.addIssue({
      code: 'custom',
      path: ['responses', 'catalogue'],
      message: 'L’identifiant, le nom et le prix du produit doivent être lus sur le portail.'
    })
  }
}

function validateReadOnlyAccount(manifest: Manifest, context: z.RefinementCtx): void {
  const account = manifest.responses?.account
  if (
    account &&
    !readField(account) &&
    (account.kind !== 'record' ||
      !readField(account.fields.id) ||
      !readField(account.fields.authenticated))
  ) {
    context.addIssue({
      code: 'custom',
      path: ['responses', 'account'],
      message: 'L’identifiant et l’authentification du compte doivent être lus sur le portail.'
    })
  }
  const source = (role: 'account' | 'catalogue') =>
    (manifest.renderedNetwork?.[role]?.responsePath ?? manifest.routes[role]).replace(/\/$/, '')
  if (source('account') === source('catalogue')) {
    context.addIssue({
      code: 'custom',
      path: ['routes', 'account'],
      message: 'Le compte et le catalogue doivent être lus dans des réponses distinctes.'
    })
  }
}

export function validateConnectorReadOnlyManifest(
  manifest: Manifest,
  context: z.RefinementCtx
): boolean {
  const issue = (path: string[], message: string) => {
    context.addIssue({ code: 'custom', path, message })
  }
  if (manifest.mode !== 'catalogue-read-only') {
    if (manifest.prestashopAccount) {
      issue(
        ['prestashopAccount'],
        'Cette lecture native du compte demande le catalogue en lecture seule.'
      )
    }
    for (const role of ['orders', 'cart', 'cartMutation'] as const) {
      if (manifest.routes[role] === undefined) {
        issue(['routes', role], 'Le connecteur complet demande cette route du portail.')
      }
    }
    if (manifest.recipe && manifest.recipe.catalogueNext === undefined) {
      issue(['recipe', 'catalogueNext'], 'La recette complète doit vérifier la pagination.')
    }
    if (manifest.catalogueCoverage !== undefined) {
      issue(
        ['catalogueCoverage'],
        'catalogueCoverage est réservé au mode lecture seule ; omets-le pour un connecteur complet.'
      )
    }
    return false
  }
  const complete = manifest.catalogueCoverage === 'complete'
  const programCatalogue = Boolean(manifest.programs?.catalogue)
  if (!complete && manifest.catalogueCoverage !== 'partial') {
    issue(['catalogueCoverage'], 'Le catalogue en lecture seule déclare sa couverture.')
  }
  if (
    complete &&
    ((programCatalogue
      ? !manifest.queryParameters?.catalogueCursor
      : !manifest.prestashopAccount ||
        !manifest.prestashopCatalogue ||
        manifest.queryParameters?.catalogueCursor !== 'page') ||
      manifest.queryParameters?.invoiceId !== undefined ||
      manifest.recipe?.catalogueNext === undefined)
  ) {
    issue(
      ['catalogueCoverage'],
      'Le catalogue complet demande un index PrestaShop ou un script de catalogue, et une recette de pagination.'
    )
  }
  if (manifest.invoiceImport?.mode !== 'manual' || manifest.orderSource !== 'invoice') {
    issue(['invoiceImport'], 'Ce mode utilise les factures importées manuellement.')
  }
  if (manifest.checkout?.state !== 'unavailable') {
    issue(['checkout'], 'Ce mode ne propose aucune commande depuis le portail.')
  }
  if (manifest.prestashopAccount) {
    const catalogue = manifest.prestashopCatalogue
    if (
      !catalogue ||
      catalogue.indexPath === manifest.loginPath ||
      catalogue.indexPath === manifest.routes.account ||
      catalogue.indexPath === manifest.routes.catalogue ||
      catalogue.categoryPaths[0] !== manifest.routes.catalogue ||
      manifest.htmlDom?.catalogue !== true ||
      manifest.htmlJson?.catalogue ||
      manifest.renderedNetwork
    ) {
      issue(
        ['prestashopCatalogue'],
        'Le catalogue natif partiel demande un index distinct et sa catégorie HTML observée.'
      )
    }
    if (
      manifest.responses?.account ||
      manifest.htmlDom?.account ||
      manifest.htmlJson?.account ||
      manifest.recipe?.account !== undefined
    ) {
      issue(
        ['prestashopAccount'],
        'Le lecteur natif fournit seul le compte authentifié et sa recette.'
      )
    }
  } else if (manifest.prestashopCatalogue) {
    issue(
      ['prestashopCatalogue'],
      'Le catalogue PrestaShop partiel demande son compte natif authentifié.'
    )
  }
  for (const [role, path] of Object.entries(manifest.routes)) {
    if (role !== 'account' && role !== 'catalogue' && path !== undefined) {
      issue(['routes', role], 'Ce mode ne déclare que les lectures compte et catalogue.')
    }
  }
  if (!complete && manifest.queryParameters !== undefined) {
    issue(['queryParameters'], 'La pagination ne fait pas partie du catalogue partiel.')
  }
  for (const field of [
    'dispatchOffer',
    'cartVariants',
    'cartWrites',
    'prestashopDocuments',
    'prestashopCart'
  ] as const) {
    if (manifest[field] !== undefined) {
      issue([field], 'Cette capacité ne fait pas partie du catalogue en lecture seule.')
    }
  }
  if (manifest.promotions?.mode === 'catalogue') {
    issue(['promotions'], 'Ce mode ne vérifie pas les promotions du portail.')
  }
  for (const field of ['responses', 'htmlDom', 'htmlJson'] as const) {
    for (const role of ['offer', 'orders', 'invoices', 'cart'] as const) {
      if (manifest[field]?.[role] !== undefined) {
        issue([field, role], 'Cette lecture ne fait pas partie du catalogue partiel.')
      }
    }
  }
  for (const role of Object.keys(manifest.programs ?? {})) {
    if (role !== 'account' && role !== 'catalogue') {
      issue(['programs', role], 'Ce mode ne livre que les scripts de compte et de catalogue.')
    }
  }
  if (!manifest.recipe) {
    issue(['recipe'], 'La recette doit vérifier le compte et le catalogue lus sur le portail.')
  } else {
    for (const [field, value] of Object.entries(manifest.recipe)) {
      if (
        field !== 'account' &&
        field !== 'catalogueFirst' &&
        !(manifest.programs && field === 'programReads') &&
        !(complete && field === 'catalogueNext') &&
        value !== undefined
      ) {
        issue(
          ['recipe', field],
          'La recette doit correspondre aux seules lectures du catalogue déclarées.'
        )
      }
    }
  }
  validateReadOnlyAccount(manifest, context)
  validateConnectorReadOnlyCatalogueProjection(manifest, context)
  return true
}
