import type { SupplierCatalogueProduct } from './supplier-adapter'
import {
  createEasyCmdSupplierAdapter,
  type EasyCmdSupplierTransport
} from './easycmd-supplier-adapter'

export const easyCmdCartFixtureOrigin = 'https://supplier.example'

export function easyCmdCartFixtureForm(
  id: string | null,
  quantities: ReadonlyMap<string, number>,
  client = '12'
) {
  const rows = [...quantities]
    .map(([article, quantity], index) => {
      const weighted = article === '202'
      const price = weighted ? '10,880000' : '12,720000'
      const total = ((weighted ? 16.32 : 12.72) * quantity).toFixed(2).replace('.', ',')
      return `<tr><td><div class="libelle">${weighted ? 'Fromage' : 'Pain'}</div>
      <input name="[${index}].conditionnement" value="${weighted ? '1,50' : '1'}">
      <input name="[${index}].unite"></td>
      <td><span class="article_prix">${weighted ? '10,88' : '12,72'}</span></td>
      <td><input name="[${index}].prixHT" value="${price}">
      <input class="inputQuantity" name="[${index}].qte" type="number" value="${quantity}" data-code="${article}" data-lot=" ">
      <input name="[${index}].article_code" value="${article}"></td>
      <td><span class="prix_total">${total}</span></td></tr>`
    })
    .join('')
  return `<form id="passerCommandeForm" action="/Home/PasserCommande" method="post">
    <input id="clientID" name="idClient" type="hidden" value="${client}">
    <input id="idCommande_text" type="text" value="CM${id ? id.padStart(6, '0') : '000000'}">
    <input name="idCommande" id="idCommande" value="${id ?? '0'}">
    <div id="modalDesFamilles"></div><script src="/Scripts/passerCommande_articles_1.js?version=1"></script>
    <table class="tableDesArticles">${rows}</table>
    <button type="submit" name="saveCmdBtn">Enregistrer</button><button name="validerCmdBtn">Valider</button>
  </form>`
}

export function createEasyCmdCartFixture(initialId: string | null = null, initialQuantity = 0) {
  const sent: { path: string; fields: string[] }[] = []
  const state = {
    client: '12',
    price: 12.72,
    selected: initialId,
    uncertain: false,
    drafts: new Map<string, Map<string, number>>(),
    closed: new Set<string>(),
    nextId: 41,
    loseCreationReply: false,
    loseQuantityReply: false,
    refuseMarker: false,
    onMarker: () => {},
    opened: '',
    sent
  }
  if (initialId) {
    state.drafts.set(initialId, new Map([['101', initialQuantity]]))
    state.nextId = Number(initialId) + 1
  }
  const response = (path: string, value: unknown) => {
    const result =
      typeof value === 'string'
        ? new Response(value, { headers: { 'content-type': 'text/html' } })
        : Response.json(value)
    Object.defineProperty(result, 'url', { value: new URL(path, easyCmdCartFixtureOrigin).href })
    return result
  }
  const reference = (id: string) => `CM${id.padStart(6, '0')}`
  const list = (validated: boolean) =>
    `<table class="table-striped"><tr><th>${validated ? 'Date de validation' : 'Date'}</th><th>Commande</th></tr>${[
      ...state.drafts.keys()
    ]
      .filter((id) => state.closed.has(id) === validated)
      .map((id) => `<tr><td>09/12/2026</td><td>${reference(id)}</td></tr>`)
      .join('')}</table>`
  const selection = {
    async read() {
      if (state.uncertain) {
        throw new Error('Création incertaine : vérifie les commandes en attente.')
      }
      return state.selected
    },
    async save(_account: string, id: string | null) {
      state.selected = id
      state.uncertain = false
    },
    async markCreating() {
      if (state.refuseMarker) {
        throw new Error('Publication refusée')
      }
      state.uncertain = true
      state.onMarker()
    }
  }
  const transport: EasyCmdSupplierTransport = {
    async openLogin() {},
    async openCheckout(target) {
      state.opened = target.cartUrl
      return 'cart'
    },
    async read(value) {
      const url = new URL(value, easyCmdCartFixtureOrigin)
      const path = url.pathname + url.search
      if (url.pathname === '/Home/CommandesValide') {
        return response(path, list(true))
      }
      if (url.pathname === '/Home/CommandesEnAttente') {
        return response(
          path,
          list(false) +
            [...state.drafts.keys()]
              .filter((id) => !state.closed.has(id))
              .map(
                (id) =>
                  `<form action="/Home/SupprimerCommande" method="post">
            <input type="hidden" name="idCommande" value="${id}">
            <input type="hidden" name="__RequestVerificationToken" value="fixture-csrf">
            <input type="hidden" name="_idCommandeToken" value="fixture-draft-token"></form>`
              )
              .join('')
        )
      }
      if (url.pathname === '/Home/SelectClient' || url.pathname === '/Home/PasserCommande') {
        const id = url.searchParams.get('idCommande')
        if (id && state.closed.has(id)) {
          return response(path, '<h1>Commande validée</h1>')
        }
        return response(
          id ? path : '/Home/PasserCommande',
          easyCmdCartFixtureForm(
            id,
            id ? (state.drafts.get(id) ?? new Map()) : new Map(),
            state.client
          )
        )
      }
      throw new Error(`Lecture fixture non autorisée : ${path}`)
    },
    async postReadForm(path) {
      if (path === '/Home/getListeFamilles') {
        return response(path, { success: true, familles: [{ idFamille: 1, libelle: 'Produits' }] })
      }
      if (path === '/Home/getListeSousFamilles') {
        return response(path, { success: true, sousFamille: [] })
      }
      if (path === '/Home/getListeArticles') {
        return response(path, {
          success: true,
          articles: [
            {
              idArticle: 101,
              code: 'P101',
              libelle: 'Pain',
              articlePrixVenteHT: state.price,
              conditionnementLotWeb: 1,
              EnStock: true
            },
            {
              idArticle: 202,
              code: 'P202',
              libelle: 'Fromage',
              articlePrixVenteHT: 16.32,
              conditionnementLotWeb: 1.5,
              EnStock: true
            }
          ]
        })
      }
      throw new Error('POST lecture fixture inconnu')
    },
    async postJson(path, payload) {
      if (
        path !== '/Home/addArticleToCommande' ||
        !payload ||
        typeof payload !== 'object' ||
        !('listArticleToAdd' in payload) ||
        !Array.isArray(payload.listArticleToAdd) ||
        !('idCommande' in payload)
      ) {
        throw new Error('Écriture fixture non autorisée')
      }
      const [article] = payload.listArticleToAdd
      const id =
        payload.idCommande === 'CM000000'
          ? String(state.nextId++)
          : String(Number(String(payload.idCommande).slice(2)))
      const lines = state.drafts.get(id) ?? new Map<string, number>()
      lines.set(String(article.article_code), Number(article.qte))
      state.drafts.set(id, lines)
      state.sent.push({ path, fields: Object.keys(payload) })
      if (state.loseCreationReply) {
        throw new Error('Réponse perdue')
      }
      return response(path, { success: true, meta_code: '200', commandeId: Number(id) })
    },
    async postCart(path, body) {
      const id = body.get('idCommande')!
      state.sent.push({ path, fields: [...body.keys()] })
      if (path === '/Home/ChangeArticleQuantite') {
        state.drafts.get(id)!.set(body.get('idArticle')!, Number(body.get('nb')))
        if (state.loseQuantityReply) {
          throw new Error('Réponse perdue')
        }
        return response(path, [{ dsisEtat: 1, dsisMessage: null, id: null }])
      }
      if (path === '/Home/SupprimerCommande') {
        state.drafts.delete(id)
        return response('/Home/CommandesEnAttente', list(false))
      }
      throw new Error('Envoi final interdit par la fixture')
    }
  }
  const adapter = (
    onDiscarded?: (accountKey: string, orderId: string) => Promise<void>,
    preserveEmptyOrderDraft?: string
  ) =>
    createEasyCmdSupplierAdapter(
      'connector-fixture',
      {
        version: 4,
        protocol: 'easycmd',
        name: 'Fournisseur fictif',
        origin: easyCmdCartFixtureOrigin,
        orderDraft: true
      },
      transport,
      selection,
      onDiscarded,
      preserveEmptyOrderDraft
    )
  const product = (weighted = false): SupplierCatalogueProduct => ({
    id: weighted ? '202' : '101',
    name: weighted ? 'Fromage' : 'Pain',
    reference: weighted ? 'P202' : 'P101',
    category: 'Produits',
    amountCents: weighted ? 1632 : 1272,
    taxBasis: 'HT',
    unit: null,
    packaging: null
  })
  return { state, adapter, product }
}
