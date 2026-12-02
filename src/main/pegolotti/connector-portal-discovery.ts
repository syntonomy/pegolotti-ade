import {
  createConnectorInvoiceDiscovery,
  type ConnectorInvoiceEvidence
} from './connector-portal-invoices'
import {
  connectorObservedPath,
  isConnectorDocumentReadPath,
  isConnectorReadPath
} from './connector-portal-route-policy'
import {
  observeConnectorPortalPage,
  withObservedDocumentRead,
  type createConnectorObservationSession,
  type PegolottiConnectorPortalEvidence
} from './connector-portal-observation'
import {
  describeConnectorPortalScriptRoutes,
  maxConnectorPortalScriptBytes
} from './connector-portal-script-evidence'
import { createEasyCmdCatalogueReader, easyCmdCataloguePaths } from './easycmd-catalogue-reader'
import { observeConnectorOrderHistory } from './easycmd-order-evidence'
import { easyCmdOrderPaths } from './easycmd-order-reader'
import { SupplierPortalContextError, SupplierPortalContractError } from './supplier-failure-log'
import { verifyObservedPrestaShopDocuments } from './prestashop-portal-proof'

type ObservationSession = ReturnType<typeof createConnectorObservationSession>
type ConnectorOrderState = keyof typeof easyCmdOrderPaths
type ConnectorCatalogueSelection =
  | { scope: 'familles' }
  | { scope: 'sous-familles' | 'articles'; id: string }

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
    async readEvidence(path: string | undefined, isCurrent: () => boolean) {
      const valid = () => isConnected() && isCurrent()
      assertCurrent(valid)
      const target = path ?? verified.path
      const prestaBrowse = !options?.diagnoseDocuments && session.prestaBrowsePaths.has(target)
      if (
        (!prestaBrowse &&
          (connectorObservedPath(target, origin) !== target ||
            !(options?.diagnoseDocuments ? isConnectorDocumentReadPath : isConnectorReadPath)(
              target
            ))) ||
        session.blockedPaths.has(target.toLowerCase()) ||
        (path !== undefined && !session.paths.has(target))
      ) {
        throw new Error('Cette page ne figure pas dans les liens de lecture observés du portail.')
      }
      const observed =
        path === undefined
          ? { evidence: verified }
          : await observeConnectorPortalPage(session, origin, target, valid)
      assertCurrent(valid)
      if (!('evidence' in observed)) {
        throw new Error('La session du portail doit être vérifiée à nouveau.')
      }
      const { evidence } = observed
      for (const link of evidence.links) {
        if (options?.diagnoseDocuments && !isConnectorDocumentReadPath(link.path)) {
          continue
        }
        session.paths.add(link.path)
        if (options?.diagnoseDocuments && /\b(factures?|invoices?|avoirs?)\b/i.test(link.label)) {
          observedInvoiceListings.add(link.path)
        }
      }
      return options?.diagnoseDocuments
        ? {
            ...evidence,
            links: evidence.links.filter(({ path }) => isConnectorDocumentReadPath(path))
          }
        : evidence
    },

    async verifyPrestaShopDocuments(
      accountPath: string,
      historyPath: string,
      isCurrent: () => boolean
    ) {
      const valid = () => isConnected() && isCurrent()
      const documentPaths = [accountPath, historyPath]
      const isBlocked = (path: string) => session.blockedPaths.has(path.toLowerCase())
      const unobservedDocuments = () =>
        new SupplierPortalContextError(
          'Le compte et l’historique doivent figurer parmi les liens de lecture observés.'
        )
      if (
        options?.diagnoseDocuments ||
        !valid() ||
        accountPath === historyPath ||
        documentPaths.some(
          (path) =>
            connectorObservedPath(path, origin) !== path ||
            !isConnectorDocumentReadPath(path) ||
            isBlocked(path)
        )
      ) {
        throw unobservedDocuments()
      }
      const homeLinksTo = (path: string) => verified.links.some((link) => link.path === path)
      for (const path of documentPaths.filter(homeLinksTo)) {
        session.paths.add(path)
      }
      if (!session.paths.has(historyPath) && homeLinksTo(accountPath)) {
        const account = await observeConnectorPortalPage(session, origin, accountPath, valid)
        assertCurrent(valid)
        if (
          'evidence' in account &&
          account.evidence.path === accountPath &&
          account.evidence.prestashop?.accountMarker &&
          account.evidence.links.some(({ path }) => path === historyPath)
        ) {
          session.paths.add(historyPath)
        }
      }
      if (documentPaths.some((path) => !session.paths.has(path) || isBlocked(path))) {
        throw unobservedDocuments()
      }
      return verifyObservedPrestaShopDocuments(
        (path, accept) => {
          assertCurrent(valid)
          const target = new URL(path, origin)
          return withObservedDocumentRead(session, target, () =>
            session.session.read(target.href, accept)
          )
        },
        new URL(accountPath, origin),
        new URL(historyPath, origin),
        valid
      )
    },

    async readCatalogue(selection: ConnectorCatalogueSelection, isCurrent: () => boolean) {
      const valid = () => isConnected() && isCurrent()
      assertCurrent(valid)
      if (!catalogue) {
        throw new SupplierPortalContextError(
          'Le sélecteur d’articles du portail connecté est indisponible.'
        )
      }
      const result =
        selection.scope === 'familles'
          ? await catalogue.readFamilies()
          : selection.scope === 'sous-familles'
            ? await catalogue.readSubfamilies(selection.id)
            : await catalogue.readArticles(selection.id)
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

    async readScript(path: string, isCurrent: () => boolean) {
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
      return {
        path,
        routes: describeConnectorPortalScriptRoutes(
          new TextDecoder().decode(bytes),
          new URL(page, origin)
        )
      }
    }
  }
}
