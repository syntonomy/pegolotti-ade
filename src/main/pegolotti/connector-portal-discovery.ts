import {
  createConnectorInvoiceDiscovery,
  type ConnectorInvoiceEvidence
} from './connector-portal-invoices'
import { connectorObservedPath, isConnectorDocumentReadPath } from './connector-portal-route-policy'
import { observeConnectorSitePage, type ConnectorSignInPage } from './connector-portal-site-read'
import {
  ConnectorPortalDataReply,
  ConnectorPortalReadRefusal
} from './connector-portal-observation-errors'
import { describeConnectorDataReply } from './connector-portal-data-read'
import { readConnectorScript } from './connector-portal-script-read'
import type { ConnectorTextRead } from './connector-portal-text-slice'
import {
  ConnectorPortalAgentActionError,
  type createConnectorObservationSession,
  type PegolottiConnectorPortalEvidence
} from './connector-portal-observation'
import { connectorEvidenceTarget, connectorScopedEvidence } from './connector-portal-origin-scope'
import { createEasyCmdCatalogueReader, easyCmdCataloguePaths } from './easycmd-catalogue-reader'
import { observeConnectorOrderHistory } from './easycmd-order-evidence'
import { easyCmdOrderPaths } from './easycmd-order-list-pages'
import { SupplierPortalContextError } from './supplier-failure-log'
import { createConnectorPrestaShopDocumentDiscovery } from './connector-prestashop-document-discovery'
import type { ConnectorCapabilityEvidence } from './connector-observed-capabilities'
import { admitsConnectorCapabilityEvidence } from './connector-delivery-terms-evidence'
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
        throw new SupplierPortalContextError(
          'commande:true ne qualifie que le formulaire de commande intégré qu’ADE reconnaît. Pour ce portail, identifie le protocole du panier dans les réponses réseau de pageRendue (méthode, chemin, requestBody) et dans les scripts, puis décris-le dans le programme du connecteur.'
        )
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
    /** A page of the portal; an address that answers with data is read with readAddress. */
    async readEvidence(path: string | undefined, isCurrent: () => boolean) {
      const page = await this.readAddress(path, isCurrent)
      if (!('links' in page)) {
        throw new ConnectorPortalAgentActionError(
          `Cette adresse renvoie des données (${page.contentType}), pas une page.`
        )
      }
      return page
    },
    async readAddress(
      path: string | undefined,
      isCurrent: () => boolean,
      read?: ConnectorTextRead
    ) {
      const valid = () => isConnected() && isCurrent()
      assertCurrent(valid)
      const target = path ?? verified.path
      const scoped = connectorEvidenceTarget(origin, target, (candidate) =>
        session.referencedOrigins.has(candidate)
      )
      if (options?.diagnoseDocuments) {
        if (
          !scoped ||
          connectorObservedPath(target, scoped.origin) !== scoped.path ||
          !isConnectorDocumentReadPath(scoped.path) ||
          session.blockedPaths.has(scoped.key.toLowerCase()) ||
          (path !== undefined && scoped.path !== '/' && !session.paths.has(scoped.key))
        ) {
          throw new ConnectorPortalAgentActionError(
            'Cette page ne figure pas dans les liens de lecture observés du diagnostic.'
          )
        }
      } else if (!scoped) {
        throw new ConnectorPortalReadRefusal(
          'off-site',
          'Cette adresse est hors du site du fournisseur et n’est référencée par aucune de ses pages.'
        )
      } else if (!session.readable(scoped.origin + scoped.path + scoped.search)) {
        throw new ConnectorPortalReadRefusal(
          'side-effect-address',
          'Cette adresse ressemble à une écriture, une déconnexion ou une validation de commande : ADE ne l’appelle pas en lecture.',
          { method: 'GET', host: new URL(scoped.origin).host, path: scoped.path }
        )
      }
      const address = { origin: scoped.origin, path: scoped.path + scoped.search }
      const observed =
        path === undefined
          ? { evidence: verified, origin }
          : await observeConnectorSitePage(session, address, valid).catch((error: unknown) => {
              if (error instanceof ConnectorPortalDataReply) {
                return describeConnectorDataReply(error, target, read, (address) => {
                  if (session.hosts.names(error.reply.url)) {
                    session.reference(address)
                  }
                })
              }
              throw error
            })
      assertCurrent(valid)
      if (!('evidence' in observed)) {
        return observed
      }
      session.paths.add(scoped.key)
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

    readScript: (path: string, isCurrent: () => boolean, read?: ConnectorTextRead | number) =>
      readConnectorScript(
        session,
        origin,
        path,
        () => isConnected() && isCurrent(),
        typeof read === 'number' ? { offset: read } : read
      )
  }
}
