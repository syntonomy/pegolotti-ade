export const CONNECTOR_PROGRAM_AUTHORING_INSTRUCTIONS = `Livre des scripts déterministes propres aux formats observés lorsque les lecteurs intégrés ou les projections ne suffisent pas. programs contient des rôles account, catalogue, offer, orders, invoices, cart, cartChange et orderConditions. Chaque rôle fournit source, le corps synchrone d’une fonction (input, broker), et reads pour ses lectures supplémentaires. Le programme retourne un objet JSON conforme au rôle natif. Aucun import, accès Node, commande système ni réseau libre n’est disponible. Le broker ne donne pas accès aux cookies ni aux secrets du profil ; un jeton de formulaire lu dans le HTML reste confiné au programme et aux requêtes autorisées, sans être copié dans les résultats, observations ou fixtures.
broker.read(chemin) consulte la session officielle et retourne {url,status,contentType,body}. broker.readMany(chemins) accepte une liste de zéro à douze chemins HTTP GET autorisés, lance au plus trois lectures simultanées et retourne les mêmes réponses dans l’ordre des chemins. Le programme reste synchrone : const replies = broker.readMany(paths); puis analyse replies[i].body pour la référence paths[i]. Aucun Promise.all n’est disponible. Chaque GET conserve les autorisations, les contrôles de session et les budgets de broker.read ; le résultat groupé reste borné à 8 Mio et chaque invocation à 128 requêtes. En cas d’échec, le lot entier échoue, les lectures déjà lancées sont drainées et les suivantes ne démarrent pas. Ne remplace pas un échec par une liste partielle. Utilise plusieurs petits lots si nécessaire, sans raccourcir la pagination ni omettre des variantes. readMany ne rend aucune page et n’effectue aucune écriture. broker.render(chemin) lit le DOM rendu d’une page GET autorisée si le fournisseur exige JavaScript. broker.select(html,{tag,id,className,hasAttribute}) retourne des nœuds {text,rawText,attributes,html} bornés ; rawText conserve le JSON exact et html permet d’explorer un sous-arbre. broker.resolve(valeur,base?) résout une adresse sur la même origine, sans élargir les routes de lecture autorisées. JSON.parse permet de lire les réponses JSON. Les lectures chaînées des fiches et variantes se font dans le script catalogue, avec des identifiants lus dans la liste. Relie prix, photos, stock, minimums et pas à la référence exacte. Ne remplace jamais un champ absent par une constante plausible.
Pour imageUrl, privilégie le src de la vignette du produit réellement observée, ou son data-image-medium-src observé si le src est absent ou désigne un substitut sans photo. Le grand format data-image-large-src ou data-full-size-image-url n’est pas le choix par défaut : il peut dépasser le budget natif de 384 Kio. Les photos du catalogue doivent rester sur l’origine fournisseur, en JPEG, PNG ou WebP, sans paramètre ni fragment ; le chargement natif est borné à cinq secondes. Ne fabrique jamais une URL de miniature en remplaçant un nom de taille, une extension ou un suffixe dans une adresse. Résous uniquement l’attribut lu avec broker.resolve et conserve null si aucune adresse admissible n’est établie. Vérifie ensuite l’affichage natif : une URL retournée ou une fixture ne prouve pas qu’une photo a été chargée.
reads déclare les chemins relatifs supplémentaires et leurs paramètres autorisés : {path:"/api/detail",queryParameters:{reference:null}} autorise une référence dynamique bornée. Une valeur littérale exige ce paramètre exact, par exemple controller:"order-detail". Un chemin REST peut utiliser au plus deux segments identifiants bornés, par exemple /orders/:id/items ; il ne permet ni segment d’action dangereux ni origine non déclarée. Une lecture d’une boutique liée rattachée pendant la session vérifiée ajoute son origine exacte, par exemple {origin:"https://boutique.fournisseur.fr",path:"/shop"} ; le script la lit avec son adresse absolue, ADE renseigne linkedOrigins depuis la tâche et relaie la même connexion. routeOrigins:{cart:"https://boutique.fournisseur.fr"} place une route intégrée (account, catalogue, orders, cart) sur cette boutique ; son script reçoit alors une adresse absolue et les écritures du panier visent cette seule origine. Une route proposée par l’agent ne constitue pas sa preuve : observe-la d’abord. N’autorise aucun endpoint d’envoi de commande ou de paiement. Les chemins de base viennent des routes du manifeste. La pagination du rôle catalogue utilise queryParameters.catalogueCursor et nextCursor ; termine seulement après la dernière page et toutes les catégories.
Le rendu protège aussi les requêtes des scripts de la page : déclare dans reads chaque endpoint XHR/fetch de lecture nécessaire et les noms de ses paramètres. Les fichiers statiques admis sont distincts de ces endpoints. Un élément absent parce que sa requête est bloquée ne prouve pas une capacité absente. Consulte la logique externe observée pour identifier ces dépendances, puis extrais localement les paramètres dynamiques du HTML avec broker.select ; ne demande ni ne publie leurs valeurs privées. Le panier natif PrestaShop se consulte avec action=show ; le SDK normalise son alias nu pour les lectures cart/cartChange/orderConditions.
cartChange reçoit le changement, le panier et le produit. broker.write({path,encoding:"form"|"json",body}) est réservé à ce rôle et aux écritures panier autorisées, avec une seule écriture par invocation. Le moteur vérifie l’autorisation puis relit le panier et conserve les autres lignes. Commence par tester les écritures sur des fixtures fictives. Pour un panier déclaré, appelle ensuite tester_manifeste_connecteur avec panierReel:true : ADE effectue un essai réel réversible sur une seule référence, vérifie les autres lignes et rétablit le panier initial. Une restauration non confirmée bloque la livraison. Aucun envoi de commande ni paiement n’est testé. orderConditions retourne {orderConditions:[…]} selon le schéma commun ; distingue le minimum produit, le pas, le minimum global ou par catégorie, le franco et une condition actuellement bloquante. Une condition non satisfaite ne signifie pas que le checkout est absent. Lis d’abord les données structurées du panier ; si une phrase du site n’est pas reconnue, lève une erreur : ADE affiche une condition inconnue sans rendre le panier illisible. Un champ texte extrait d’une fiche s’arrête au libellé suivant (Origine, Marque…).
Teste chaque rôle avec tester_manifeste_connecteur avant livraison. Fournis tests:[{name,role,input,responses:[{path,body,contentType?,status?}],expected,writes?}]. Les écritures fictives attendues donnent {path,encoding,body,response:{body,contentType?,status?}}. Une fixture négative peut porter expectedFailure:true. Inclue des formats représentatifs, un minimum et un pas non unitaires, des champs absents, la pagination et un changement de référence ; ne copie aucune donnée client réelle. Chaque script doit réussir au moins une fixture positive. Une modification du manifeste invalide ses tests précédents.
recipe conserve la recette d’intégration native avec les deux références fictives documentées. Pour chaque lecture chaînée supplémentaire nécessaire à cette recette, ajoute recipe.programReads:[{path,body,transport?,contentType?,status?}]. Ce sont des réponses fictives, jamais des pages du compte réel. transport vaut http par défaut ; utilise transport:"rendered" pour le DOM fictif fourni à broker.render. Les réponses HTTP et rendues d’une même URL sont distinctes : un avertissement rendu du panier ne remplace pas son HTML HTTP et ses quantités dynamiques. Une même fiche fictive peut servir au catalogue et au panier natif : fournis aussi son formulaire, ses identifiants, ses variantes et son minimum lorsque le lecteur panier les utilise. Les réponses HTTP explicites par route remplacent les réponses par défaut de la recette ; elles doivent rester cohérentes avec les deux références et les gestes documentés. Pour le panier natif fictif, les quantités testées sont 2, puis 3, puis 1, puis retrait : ses fiches de riz ont donc minimum et pas 1. Les règles non unitaires du fournisseur sont vérifiées séparément dans tests, puis dans le panier réel réversible ; ne modifie pas les gestes fixes pour les contourner. Les métadonnées optionnelles non publiées restent inconnues, sans colisage ou attribut inventé. Un programme remplace la projection, le JSON embarqué et la capture réseau du même rôle ; le drapeau HTML natif requis pour parcourir les catégories peut rester présent. La recette fixe et les tests propres au script sont complémentaires : une réussite sur les deux riz ne valide pas à elle seule tous les cas du fournisseur.
Le contrat renvoie aussi un exemple complet PrestaShop scripté avec catalogue, fiches et formulaire natif, plus nativeCartRecipe construit par le moteur : references, initial, steps et addProductDocument sont les données fictives exactes utilisées. Tu n’as pas besoin du dépôt source pour les découvrir. Si recipe.programReads remplace la fiche du riz5, conserve dans sa réponse le formulaire de addProductDocument, ses champs et sa structure, puis ajoute ou adapte seulement les données fictives lues par ton script ; ne remplace jamais le panier HTTP dynamique par un état fixe. Le second exemple de programTestExamples montre un minimum par catégorie chargé par GET avec un jeton strictement fictif : la fixture rendered contient ce jeton, l’API fictive renvoie les règles et le programme confine la valeur à sa requête. Dans le portail réel, relève les chemins, paramètres et formats réellement observés et conserve les règles globales et par catégorie séparément ; aucune valeur de cet exemple ne constitue une preuve pour le fournisseur.
Lis les diagnostics renvoyés : étape, champs attendus et constatés, route manquante ou rôle non testé. Corrige le script et relance les tests ; ne supprime pas une capacité déjà observée pour obtenir un succès. L’inventaire distingue verified, unsupported et not-discovered avec leur source. Une adresse image n’établit pas son affichage, une promotion non observée n’est pas déclarée absente, et des PDF explicitement désactivés ne suppriment pas les commandes du portail. Termine par livrer_manifeste_connecteur uniquement après la recette et les lectures réelles, puis worker_done.`

const catalogueSource = `const page = JSON.parse(broker.read(input.path).body);
const products = page.items.map(function(row) {
  const detail = JSON.parse(broker.read('/api/product?reference=' + encodeURIComponent(row.reference)).body);
  return {
    id: row.id, name: row.name, reference: row.reference,
    amountCents: detail.amountCents, taxBasis: detail.taxBasis,
    minQuantity: detail.minimum, quantityStep: detail.step,
    imageUrl: detail.imageUrl == null ? null : detail.imageUrl,
    stockEvidence: detail.stockEvidence == null ? null : detail.stockEvidence
  };
});
return {products: products, nextCursor: page.next};`

export const CONNECTOR_PROGRAM_AUTHORING_EXAMPLE = {
  version: 1,
  name: 'Grossiste de recette',
  origin: 'https://grossiste.example.com',
  loginPath: '/compte',
  mode: 'catalogue-read-only',
  catalogueCoverage: 'complete',
  routes: { account: '/api/me', catalogue: '/api/catalogue' },
  queryParameters: { catalogueCursor: 'cursor' },
  invoiceImport: {
    mode: 'manual',
    reason: 'Cet exemple fictif ne possède aucun espace de factures.'
  },
  orderSource: 'invoice',
  checkout: {
    state: 'unavailable',
    reason: 'Cet exemple illustre seulement la lecture du catalogue.'
  },
  programs: {
    catalogue: {
      source: catalogueSource,
      reads: [{ path: '/api/product', queryParameters: { reference: null } }]
    }
  },
  recipe: {
    account: { id: 'fixture-account', authenticated: true },
    catalogueFirst: {
      items: [{ id: 'rice-5', name: 'Riz basmati', reference: 'RIZ-5' }],
      next: 'second'
    },
    catalogueNext: {
      items: [{ id: 'rice-10', name: 'Riz basmati', reference: 'RIZ-10' }],
      next: null
    },
    programReads: [
      {
        path: '/api/product?reference=RIZ-5',
        body: JSON.stringify({ amountCents: 2100, taxBasis: 'HT', minimum: 1, step: 1 })
      },
      {
        path: '/api/product?reference=RIZ-10',
        body: JSON.stringify({ amountCents: 3900, taxBasis: 'HT', minimum: 1, step: 1 })
      }
    ]
  }
}

export const CONNECTOR_PROGRAM_TEST_EXAMPLE = {
  name: 'Fiche liée avec minimum et pas non unitaires',
  role: 'catalogue',
  input: { path: '/api/catalogue', role: 'catalogue' },
  responses: [
    {
      path: '/api/catalogue',
      body: JSON.stringify({
        items: [{ id: 'flour-1', name: 'Farine', reference: 'FARINE-1' }],
        next: null
      })
    },
    {
      path: '/api/product?reference=FARINE-1',
      body: JSON.stringify({ amountCents: 1490, taxBasis: 'HT', minimum: 3, step: 3 })
    }
  ],
  expected: {
    products: [
      {
        id: 'flour-1',
        name: 'Farine',
        reference: 'FARINE-1',
        amountCents: 1490,
        taxBasis: 'HT',
        minQuantity: 3,
        quantityStep: 3,
        imageUrl: null,
        stockEvidence: null
      }
    ],
    nextCursor: null
  }
}

export const CONNECTOR_PROGRAM_ROLE_EXAMPLES = {
  account: `const data = JSON.parse(broker.read(input.path).body);
return {id: String(data.customer.id), authenticated: data.session.authenticated === true};`,
  catalogue: catalogueSource,
  offer: `const data = JSON.parse(broker.read(input.path).body);
return {product: data.product, currency: data.currency, priceBasis: data.priceBasis, vatRate: data.vatRate, stockPacks: data.stockPacks, availableOn: data.availableOn, deliveryOn: data.deliveryOn, validThrough: data.validThrough};`,
  orders: `const data = JSON.parse(broker.read(input.path).body);
return {orders: data.orders};`,
  invoices: `const data = JSON.parse(broker.read(input.path).body);
return {invoices: data.invoices};`,
  cart: `const data = JSON.parse(broker.read(input.path).body);
return {lines: data.lines, totalCents: data.totalCents};`,
  cartChange: `const state = JSON.parse(broker.read(input.path).body);
const reply = broker.write({path: '/api/cart/lines', encoding: 'json', body: {action: input.change.kind, lineId: input.change.lineId, productId: input.change.productId, quantity: input.change.quantity, token: state.csrf}});
const result = JSON.parse(reply.body);
if (result.success !== true) { throw new Error('cart-change-not-confirmed'); }
return {success: true};`,
  orderConditions: `const data = JSON.parse(broker.read(input.path).body);
return {orderConditions: data.conditions.map(function(condition) {
  return Object.assign({}, condition, {observedAt: input.observedAt, sourceUrl: broker.resolve(condition.sourceUrl, input.path)});
})};`
}
