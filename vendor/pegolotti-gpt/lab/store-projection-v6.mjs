/** Explicit store products and supplier references. No name matching, inferred
 * transitivity, runtime turnover parser or financial decision lives here. */
// Pure source subset; extraction and unchanged line ranges: docs/STORE-PROJECTION-SOURCES.json.
import { normalizeV4 } from './offers-v4.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const units = ['piece', 'g', 'kg', 'ml', 'l', 'm', 'sale_unit'];

const text = (value, label, max = 100000, fallback) => {
  value ??= fallback;
  if (typeof value !== 'string' || value.length > max) throw new Error(`${label} : texte attendu.`);
  return value;
};
function id(value, label) {
  const result = text(value, label, 150);
  if (!result.trim() || /[\u0000-\u001f]/.test(result)) throw new Error(`${label} : identifiant non valide.`);
  return result;
}
function oneOf(value, allowed, label) {
  if (!allowed.includes(value)) throw new Error(`${label} : valeur non admise.`);
  return value;
}
function unique(rows, key, label) {
  const values = rows.map(key);
  if (new Set(values).size !== values.length) throw new Error(`${label} : doublon.`);
}

/** A need has at most one canonical product. Multiple needs may use that same
 * product; one supplier offer may have several independently confirmed links. */
export function normalizeCatalog(input, scenario) {
  const data = normalizeV4(scenario);
  if (!object(input) || !['products', 'references', 'needProducts'].every(key => Array.isArray(input[key]))) {
    throw new Error('Catalogue magasin : products, references et needProducts attendus.');
  }
  if (input.products.length > 20000 || input.references.length > 100000 || input.needProducts.length > 500) throw new Error('Catalogue magasin trop volumineux.');
  const products = input.products.map(row => {
    if (!object(row)) throw new Error('Produit magasin non valide.');
    const sku = text(row.sku, 'SKU magasin', 200), name = text(row.name, 'Nom produit', 500);
    if (!sku.trim() || !name.trim()) throw new Error('SKU et nom du produit magasin requis.');
    return { id: id(row.id, 'Produit magasin'), sku, name, description: text(row.description, 'Description produit', 100000, ''),
      unit: oneOf(row.unit, units, 'Unité produit'), family: text(row.family, 'Famille produit', 200, '') };
  });
  unique(products, row => row.id, 'Produits magasin');
  unique(products, row => row.sku.normalize('NFKC').trim().toUpperCase(), 'SKU magasin');
  const productIds = new Set(products.map(row => row.id)), offerIds = new Set(data.offers.map(row => row.id));
  const needIds = new Set(data.items.map(row => row.id));
  const references = input.references.map(row => {
    if (!object(row)) throw new Error('Référence fournisseur non valide.');
    const productId = id(row.productId, 'Produit de référence'), offerId = id(row.offerId, 'Offre de référence');
    if (!productIds.has(productId) || !offerIds.has(offerId)) throw new Error('Référence : produit ou offre inconnu.');
    return { id: id(row.id, 'Référence fournisseur'), productId, offerId,
      kind: oneOf(row.kind, ['identical', 'substitute'], 'Type de référence'),
      decision: oneOf(row.decision, ['accepted', 'pending', 'rejected'], 'Décision de référence'),
      note: text(row.note, 'Preuve de référence', 100000, '') };
  });
  unique(references, row => row.id, 'Références fournisseur');
  unique(references, row => JSON.stringify([row.productId, row.offerId]), 'Lien produit et offre');
  const needProducts = input.needProducts.map(row => {
    if (!object(row)) throw new Error('Association besoin et produit non valide.');
    const needId = id(row.needId, 'Besoin'), productId = id(row.productId, 'Produit du besoin');
    if (!needIds.has(needId) || !productIds.has(productId)) throw new Error('Association : besoin ou produit inconnu.');
    return { needId, productId };
  });
  unique(needProducts, row => row.needId, 'Produit canonique par besoin');
  return { products, references, needProducts };
}

/** Store mode requires a direct accepted link. Supplier product keys stay raw
 * so shared stock pools retain their technical identity. */
export function projectStoreScenario(scenario, inputCatalog) {
  const data = normalizeV4(scenario), catalog = normalizeCatalog(inputCatalog, data);
  const byNeed = new Map(catalog.needProducts.map(row => [row.needId, row.productId]));
  const items = data.items.map(need => ({ ...need, productKey: byNeed.has(need.id) ? `store:${byNeed.get(need.id)}` : `store:unlinked:${need.id}` }));
  const compatibilities = items.flatMap(need => {
    const productId = byNeed.get(need.id);
    return productId ? catalog.references.filter(row => row.productId === productId).map(row => ({ needId: need.id, offerId: row.offerId,
      kind: row.kind === 'identical' ? 'exact' : 'alternative', decision: row.decision, note: row.note })) : [];
  });
  return normalizeV4({ ...data, items, compatibilities });
}

/** Native link-only projection: preserves incomplete item data; caller owns input validation. */
export function projectStoreLinksV6(inputItems, catalog) {
  const data = { items: inputItems };
  const byNeed = new Map(catalog.needProducts.map(row => [row.needId, row.productId]));
  const items = data.items.map(need => ({ ...need, productKey: byNeed.has(need.id) ? `store:${byNeed.get(need.id)}` : `store:unlinked:${need.id}` }));
  const compatibilities = items.flatMap(need => {
    const productId = byNeed.get(need.id);
    return productId ? catalog.references.filter(row => row.productId === productId).map(row => ({ needId: need.id, offerId: row.offerId,
      kind: row.kind === 'identical' ? 'exact' : 'alternative', decision: row.decision, note: row.note })) : [];
  });
  return { items, compatibilities };
}
