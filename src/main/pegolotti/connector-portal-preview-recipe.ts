import assert from 'node:assert/strict'
import type {
  PegolottiDeclarativeSupplierManifest,
  PegolottiOdooSupplierManifest
} from '../../shared/pegolotti-connector-manifest'
import { readOdooCataloguePreview } from './odoo-catalogue-preview'
import { readDeclarativeSupplierCataloguePreview } from './declarative-supplier-catalogue-preview'
import { SupplierLoginRequired } from './supplier-adapter'

const wrongAccount = '0'.repeat(64)
const signedOutFailure = 'La recette 3D accepte la page déconnectée.'

export function verifyDeclarativeConnectorPortalPreview(
  manifest: PegolottiDeclarativeSupplierManifest,
  account: string
): void {
  const preview = manifest.portalPreview
  if (preview?.kind !== 'html') {
    return
  }
  const { authenticatedHtml, signedOutHtml } = preview.recipe
  const read = (html: string, expectedAccount: string) =>
    readDeclarativeSupplierCataloguePreview(html, manifest, expectedAccount)
  assert.deepEqual(read(authenticatedHtml, account), {
    title: 'Catalogue de recette',
    products: ['Riz basmati 5 kg', 'Riz basmati 10 kg'],
    url: new URL(preview.path, manifest.origin).href
  })
  assert.throws(() => read(authenticatedHtml, wrongAccount), SupplierLoginRequired)
  assert.throws(() => read(signedOutHtml, account), SupplierLoginRequired, signedOutFailure)
}

export function verifyOdooConnectorPortalPreview(
  manifest: PegolottiOdooSupplierManifest,
  authenticatedHtml: string,
  account: string
): void {
  const catalogue = readOdooCataloguePreview(authenticatedHtml, manifest, account)
  assert.deepEqual(catalogue.products, ['Riz basmati 5 kg'])
  assert.equal(catalogue.url, new URL(manifest.routes.catalogue, manifest.origin).href)
  assert.throws(
    () => readOdooCataloguePreview(authenticatedHtml, manifest, wrongAccount),
    SupplierLoginRequired
  )
  const signedOutHtml = authenticatedHtml.replace(
    '<script>odoo.__session_info__ = {"uid":37,"is_public":false};</script>',
    ''
  )
  assert.throws(
    () => readOdooCataloguePreview(signedOutHtml, manifest, account),
    SupplierLoginRequired,
    signedOutFailure
  )
}
