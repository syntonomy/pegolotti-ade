import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { pegolottiCatalogueSearchInput } from '../../shared/pegolotti-catalogue-search'
import { pegolottiInvoiceDownloadSettings } from '../../shared/pegolotti-invoice-download-settings'
import { pegolottiLiveSupplierIdSchema as fournisseur } from '../../shared/pegolotti-supplier-id-schema'
import type { PegolottiService } from '../pegolotti'
import { supplierCollectionStatus } from './pegolotti-supplier-collection-tools'
import type { pegolottiToolReader } from './pegolotti-supplier-mcp-access'
import { PegolottiToolRefusal, pegolottiToolUnsupported } from './pegolotti-tool-failure'

export type SupplierCatalogueActionReadings = {
  commerce?: Partial<
    Pick<PegolottiService['commerce'], 'beginImport' | 'checkLiveOffer' | 'promotions'>
  >
  checkConnection?: PegolottiService['checkConnection']
  invoiceDownloads?: Pick<PegolottiService['invoiceDownloads'], 'read' | 'set'>
}

const exactProduct = { fournisseur, produit: pegolottiCatalogueSearchInput.shape.produit.unwrap() }
const localRead = { readOnlyHint: true, openWorldHint: false }
const localAction = { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
const portalAction = { ...localAction, openWorldHint: true }

export function registerPegolottiSupplierCatalogueActions(
  server: McpServer,
  read: ReturnType<typeof pegolottiToolReader<SupplierCatalogueActionReadings>>,
  scope: 'suppliers' | 'price-watch',
  allowWrites?: () => boolean
): void {
  server.registerTool(
    'consulter_historique_promotions_produit',
    {
      description:
        'Consulte les dates de début, de dernière observation et de fin des promotions pour une référence catalogue exacte.',
      annotations: localRead,
      inputSchema: exactProduct
    },
    ({ fournisseur, produit }) =>
      read(
        fournisseur,
        async (service) =>
          (await service.commerce?.promotions?.observations.periods(fournisseur, produit)) ?? []
      )
  )
  server.registerTool(
    'verifier_offre_catalogue_fournisseur',
    {
      description:
        'Vérifie le prix, la disponibilité, le conditionnement et le mode de réception actuels depuis la fiche Catalogue, avec le compte déjà autorisé.',
      annotations: { readOnlyHint: true, openWorldHint: true },
      inputSchema: exactProduct
    },
    ({ fournisseur, produit }, { signal }) =>
      read(fournisseur, (service, isCurrent) => {
        if (!service.commerce?.checkLiveOffer) {
          throw pegolottiToolUnsupported('la vérification en direct des offres')
        }
        return service.commerce.checkLiveOffer(
          fournisseur,
          produit,
          () => !signal.aborted && isCurrent()
        )
      })
  )
  if (scope === 'price-watch') {
    return
  }
  const assertAction = (signal: AbortSignal) => {
    signal.throwIfAborted()
    if (allowWrites?.() === false) {
      throw new PegolottiToolRefusal(
        'access_missing',
        'Les écritures ne sont pas autorisées pour cet agent.'
      )
    }
  }
  server.registerTool(
    'importer_catalogue_fournisseur',
    {
      description:
        'Lance ou reprend l’import du catalogue, comme le bouton Catalogue. Renvoie son état et la progression connue.',
      annotations: portalAction,
      inputSchema: { fournisseur }
    },
    ({ fournisseur }, { signal }) =>
      read(fournisseur, (service) => {
        assertAction(signal)
        if (!service.commerce?.beginImport) {
          throw pegolottiToolUnsupported('l’import du catalogue')
        }
        return service.commerce.beginImport(fournisseur)
      })
  )
  server.registerTool(
    'verifier_connexion_fournisseur',
    {
      description:
        'Vérifie la session autorisée du fournisseur depuis son espace Fournisseurs. Le restaurateur se connecte lui-même si le portail le demande.',
      annotations: portalAction,
      inputSchema: { fournisseur }
    },
    ({ fournisseur }, { signal }) =>
      read(fournisseur, async (service) => {
        assertAction(signal)
        const result = await service.checkConnection?.(fournisseur)
        const supplier = result?.suppliers.find(({ id }) => id === fournisseur)
        if (!supplier) {
          throw new PegolottiToolRefusal(
            'data_missing',
            'Pegolotti n’a pas pu lire l’état de la connexion de ce fournisseur.'
          )
        }
        return supplierCollectionStatus(supplier)
      })
  )
  server.registerTool(
    'consulter_cadence_factures_fournisseur',
    {
      description:
        'Consulte l’intervalle et le plafond de téléchargement PDF, ainsi que les limites du connecteur.',
      annotations: localRead,
      inputSchema: { fournisseur }
    },
    ({ fournisseur }) =>
      read(
        fournisseur,
        async (service) => (await service.invoiceDownloads?.read(fournisseur)) ?? null
      )
  )
  server.registerTool(
    'regler_cadence_factures_fournisseur',
    {
      description:
        'Enregistre la cadence demandée par le restaurateur. Indique le délai en secondes et le maximum de PDF par heure, dans les limites du fournisseur.',
      annotations: localAction,
      inputSchema: { fournisseur, ...pegolottiInvoiceDownloadSettings.shape }
    },
    ({ fournisseur, intervalSeconds, maxPerHour }, { signal }) =>
      read(fournisseur, (service) => {
        assertAction(signal)
        if (!service.invoiceDownloads) {
          throw pegolottiToolUnsupported('le réglage de la cadence de téléchargement')
        }
        return service.invoiceDownloads.set(fournisseur, { intervalSeconds, maxPerHour })
      })
  )
}
