import {
  createConnectorInvoiceDiscovery,
  type ConnectorInvoiceEvidence
} from './connector-portal-invoices'
import {
  connectorObservedPath,
  isConnectorDocumentReadPath,
  isConnectorReadPath
} from './connector-portal-route-policy'
import { observeConnectorSitePage, type ConnectorSignInPage } from './connector-portal-site-read'
import {
  ConnectorPortalAgentActionError,
  type createConnectorObservationSession,
  type PegolottiConnectorPortalEvidence
} from './connector-portal-observation'
import { connectorEvidenceTarget, connectorScopedEvidence } from './connector-portal-origin-scope'
import {
  describeConnectorPortalScriptRoutes,
  maxConnectorPortalScriptBytes
} from './connector-portal-script-evidence'
import { createEasyCmdCatalogueReader, easyCmdCataloguePaths } from './easycmd-catalogue-reader'
import { observeConnectorOrderHistory } from './easycmd-order-evidence'
import { easyCmdOrderPaths } from './easycmd-order-list-pages'
import { SupplierPortalContextError, SupplierPortalContractError } from './supplier-failure-log'
import { createConnectorPrestaShopDocumentDiscovery } from './connector-prestashop-document-discovery'
import type { ConnectorCapabilityEvidence } from './connector-observed-capabilities'
import { admitsConnectorCapabilityEvidence } from './connector-delivery-terms-evidence'
import { supplierObservationText } from './supplier-portal-observation-data'
import { createEasyCmdDraftDiscovery } from './connector-easycmd-draft-evidence'
import {
  readEasyCmdCatalogueSelection,
  type ConnectorCatalogueSelection
} from './connector-easycmd-catalogue-selection'

type ObservationSession = ReturnType<typeof createConnectorObservationSession> & {
  signInPage?: ConnectorSignInPage
}
type ConnectorOrderState = keyof typeof easyCmdOrderPaths

function assertCurrent(isCurrent: () => boolean) {
  if (!isCurrent()) {
    throw new Error('La session du portail a changé.')
  }
}

function connectEasyCmdCatalogue(
  session: ObservationSession,
  origin: string,
  isCurrent: () => boolean
) {
  const { entry, preparation, families, subfamilies, articles } = easyCmdCataloguePaths
  session.paths.add(entry)
  session.paths.add(preparation)
  for (const path of [families, subfamilies, articles]) {
    session.formReadPaths.add(path)
  }
  return createEasyCmdCatalogueReader(origin, {
    readHtml: (path) => {
      assertCurrent(isCurrent)
      return session.session.read(new URL(path, origin).href)
    },
    postReadForm: (path, body) => {
      assertCurrent(isCurrent)
      return session.session.postReadForm(new URL(path, origin).href, body)
    }
  })
}

export function createConnectorPortalDiscovery(
  session: ObservationSession,
  origin: string,
  verified: PegolottiConnectorPortalEvidence,
  isConnected: () => boolean,
  options?: { diagnoseDocuments: true }
) {
  const documents = createConnectorPrestaShopDocumentDiscovery(
    session,
    origin,
    verified,
    isConnected,
    options?.diagnoseDocuments === true
  )
  const easyCmd = verified.catalogueProtocol === 'easycmd'
  const catalogue =
    easyCmd && !options?.diagnoseDocuments
      ? connectEasyCmdCatalogue(session, origin, isConnected)
      : undefined
  const observedOrders = new Map<
    ConnectorOrderState,
    Awaited<ReturnType<typeof observeConnectorOrderHistory>>
  >()
  const observedInvoiceListings = new Set<string>()
  const verifyEasyCmdOrderDraft = createEasyCmdDraftDiscovery(session, origin, isConnected)
  async function readOrderEvidence(
    state: ConnectorOrderState,
    isCurrent: () => boolean,
    refresh = false
  ) {
    const valid = () => isConnected() && isCurrent()
    assertCurrent(valid)
    const path = easyCmdOrderPaths[state]
    if (!easyCmd || session.blockedPaths.has(path.toLowerCase())) {
      throw new SupplierPortalContextError(
        'La liste de commandes ne figure pas dans les liens observés du portail.'
      )
    }
    const existing = observedOrders.get(state)
    if (existing && !refresh) {
      return existing
    }
    const result = await observeConnectorOrderHistory(
      session,
      origin,
      state,
      valid,
      options?.diagnoseDocuments
    )
    assertCurrent(valid)
    if (options?.diagnoseDocuments || result.details?.tables !== null) {
      observedOrders.set(state, result)
    }
    return result
  }

  const readInvoiceEvidence = createConnectorInvoiceDiscovery({
    session,
    origin,
    verified,
    observedInvoiceListings,
    readOrderEvidence,
    diagnoseDocuments: options?.diagnoseDocuments
  })

  return {
    origin,
    verifyEasyCmdOrderDraft,
    async readOrderDraftEvidence(isCurrent: () => boolean) {
      if (!catalogue) {
        throw new SupplierPortalContextError('Le protocole de commande reste à identifier.')
      }
      const { accountKey: ignored, ...evidence } = await verifyEasyCmdOrderDraft(isCurrent)
      void ignored
      return {
        ...evidence,
        capabilities: [{ capability: 'cart', state: 'verified', source: evidence.path }]
      }
    },
    async verifyEasyCmdAccount(isCurrent: () => boolean) {
      const valid = () => isConnected() && isCurrent()
      assertCurrent(valid)
      if (!catalogue) {
        throw new SupplierPortalContextError(
          'Le sélecteur d’articles du portail connecté est indisponible.'
        )
      }
      const accountKey = await catalogue.verifyAccount()
      assertCurrent(valid)
      return accountKey
    },
    async readEvidence(path: string | undefined, isCurrent: () => boolean) {
      const valid = () => isConnected() && isCurrent()
      assertCurrent(valid)
      const target = path ?? verified.path
      const scoped = connectorEvidenceTarget(origin, target)
      const primary = scoped?.origin === origin
      const prestaBrowse =
        !options?.diagnoseDocuments && primary && session.prestaBrowsePaths.has(target)
      if (
        !scoped ||
        (!prestaBrowse &&
          (connectorObservedPath(target, scoped.origin) !== scoped.path ||
            !(options?.diagnoseDocuments ? isConnectorDocumentReadPath : isConnectorReadPath)(
              scoped.path
            ))) ||
        session.blockedPaths.has(scoped.key.toLowerCase()) ||
        (path !== undefined && scoped.path !== '/' && !session.paths.has(scoped.key))
      ) {
        throw new ConnectorPortalAgentActionError(
          'Cette page ne figure pas dans les liens de lecture observés. Toute origine https du site du fournisseur se lit par son adresse absolue observée.'
        )
      }
      const observed =
        path === undefined
          ? { evidence: verified, origin }
          : await observeConnectorSitePage(session, scoped, valid)
      assertCurrent(valid)
      // A redirect inside the site is followed: the page belongs to the origin that answered.
      const answered = observed.origin
      const { evidence } = observed
      for (const link of evidence.links) {
        if (options?.diagnoseDocuments && !isConnectorDocumentReadPath(link.path)) {
          continue
        }
        session.paths.add(answered === origin ? link.path : answered + link.path)
        if (options?.diagnoseDocuments && /\b(factures?|invoices?|avoirs?)\b/i.test(link.label)) {
          observedInvoiceListings.add(link.path)
        }
      }
      return options?.diagnoseDocuments
        ? {
            ...evidence,
            links: evidence.links.filter(({ path }) => isConnectorDocumentReadPath(path))
          }
        : connectorScopedEvidence(session, answered, evidence)
    },

    verifyPrestaShopDocuments: documents.verify,
    readDocumentRequirements: documents.requirements,
    readCapabilityRequirements: () =>
      isConnected() ? [...session.capabilityEvidence.values()].map((fact) => ({ ...fact })) : [],
    recordCapabilityEvidence(fact: ConnectorCapabilityEvidence) {
      if (
        isConnected() &&
        connectorObservedPath(fact.source, origin) === fact.source &&
        admitsConnectorCapabilityEvidence(session.capabilityEvidence, fact)
      ) {
        session.capabilityEvidence.set(`${fact.capability}:${fact.source}`, { ...fact })
      }
    },

    async readCatalogue(
      selection: ConnectorCatalogueSelection,
      isCurrent: () => boolean,
      replayAccountKey?: string
    ) {
      const valid = () => isConnected() && isCurrent()
      assertCurrent(valid)
      if (!catalogue) {
        throw new SupplierPortalContextError(
          'Le sélecteur d’articles du portail connecté est indisponible.'
        )
      }
      const result = await readEasyCmdCatalogueSelection(
        catalogue,
        selection,
        () => assertCurrent(valid),
        replayAccountKey
      )
      assertCurrent(valid)
      const rows = result.rows.slice(0, selection.scope === 'articles' ? 8 : 160)
      return { count: result.count, rows, sampled: result.count > rows.length }
    },

    readOrderEvidence,

    async readInvoiceEvidence(
      isCurrent: () => boolean,
      refresh = false
    ): Promise<ConnectorInvoiceEvidence> {
      if (!easyCmd) {
        throw new SupplierPortalContextError('Ce portail ne fournit pas de registre Easy CMD.')
      }
      return readInvoiceEvidence(() => isConnected() && isCurrent(), refresh)
    },

    async readScript(path: string, isCurrent: () => boolean, offset = 0) {
      const valid = () => isConnected() && isCurrent()
      assertCurrent(valid)
      const page = session.scriptPages.get(path)
      if (!page || session.blockedPaths.has(path.toLowerCase())) {
        throw new SupplierPortalContextError(
          'Ce script ne figure pas parmi les ressources observées du portail.'
        )
      }
      const response = await session.session.read(
        new URL(path, origin).href,
        'application/javascript, text/javascript, application/ecmascript, text/ecmascript'
      )
      if (!response.ok) {
        throw new SupplierPortalContractError(
          `Le portail refuse la lecture du script (HTTP ${response.status}).`
        )
      }
      if (
        response.redirected ||
        !/^(?:text|application)\/(?:x-)?(?:javascript|ecmascript)\b/i.test(
          response.headers.get('content-type') ?? ''
        )
      ) {
        throw new SupplierPortalContractError(
          'Le portail ne sert pas ce script sous une forme lisible.'
        )
      }
      const bytes = await response.arrayBuffer()
      assertCurrent(valid)
      if (bytes.byteLength > maxConnectorPortalScriptBytes) {
        throw new SupplierPortalContractError('Ce script dépasse la taille de lecture autorisée.')
      }
      const source = new TextDecoder().decode(bytes)
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > source.length) {
        throw new SupplierPortalContextError('Le point de reprise du script est invalide.')
      }
      const end = Math.min(source.length, offset + 24 * 1024)
      return {
        path,
        routes: describeConnectorPortalScriptRoutes(source, new URL(page, origin)),
        source: supplierObservationText(source.slice(offset, end), 24 * 1024),
        offset,
        nextOffset: end < source.length ? end : null,
        truncated: end < source.length
      }
    }
  }
}
