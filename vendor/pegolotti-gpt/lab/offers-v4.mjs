/** Extracted normalizeV4 and its unchanged validation helpers; source in docs/LAB-SOURCES.json. */
const FORMAT = 'offers-v4';
const UNITS = ['piece', 'g', 'kg', 'ml', 'l', 'm', 'sale_unit'];
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const enumValue = (value, values, label, fallback) => {
  value ??= fallback; if (!values.includes(value)) throw new Error(`${label} : valeur non admise.`); return value;
};
function text(value, label, max = 100000, fallback = '') {
  value ??= fallback; if (typeof value !== 'string' || value.length > max) throw new Error(`${label} : texte attendu (${max} caractères maximum).`); return value;
}
function number(value, label, min = 0, max = 1e12, integer = false) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || integer && !Number.isSafeInteger(value)) throw new Error(`${label} : nombre ${integer ? 'entier ' : ''}hors limites.`); return value;
}
const nullable = (value, label, min = 0, max = 1e12, integer = false) => value == null ? null : number(value, label, min, max, integer);
const date = (value, label, optional = false) => {
  if (optional && (value == null || value === '')) return '';
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) throw new Error(`${label} : date AAAA-MM-JJ attendue.`); return value;
};
export function normalizeV4(input) {
  if (!object(input) || input.format !== FORMAT) throw new Error('Scénario offers-v4 attendu.');
  for (const k of ['items', 'suppliers', 'offers', 'compatibilities']) if (!Array.isArray(input[k])) throw new Error(`${k} doit être un tableau.`);
  if (input.items.length > 500 || input.suppliers.length > 200 || input.offers.length > 20000 || input.compatibilities.length > 100000) throw new Error('Scénario trop volumineux.');
  const id = (v, label) => { v = text(v, label, 150); if (!v || /[\u0000-\u001f]/.test(v)) throw new Error(`${label} non valide.`); return v; };
  const unique = (rows, label) => { if (new Set(rows.map(x => x.id)).size !== rows.length) throw new Error(`${label} : identifiants dupliqués.`); };
  const suppliers = input.suppliers.map(s => ({ id: id(s.id, 'Fournisseur'), name: text(s.name, 'Nom fournisseur', 200), agreementText: text(s.agreementText, 'Accord fournisseur') }));
  unique(suppliers, 'Fournisseurs'); const supplierIds = new Set(suppliers.map(x => x.id));
  const offers = input.offers.map(o => {
    if (!supplierIds.has(o.supplierId)) throw new Error('Une offre cite un fournisseur inconnu.');
    return { id: id(o.id, 'Offre'), supplierId: o.supplierId, sku: text(o.sku, 'SKU', 200), name: text(o.name, 'Nom offre', 500), productKey: id(o.productKey, 'Identité produit'),
      description: text(o.description, 'Description'), packText: text(o.packText, 'Conditionnement', 10000), formatKey: text(o.formatKey, 'Format', 200),
      packQuantity: nullable(o.packQuantity, 'Contenu colis', Number.MIN_VALUE), packUnit: enumValue(o.packUnit, UNITS, 'Unité colis', 'sale_unit'),
      price: nullable(o.price, 'Prix brut', 0, 1e9), priceBasis: enumValue(o.priceBasis, ['pack', 'piece', 'kg', 'l', 'm'], 'Base de prix', 'pack'), currency: enumValue(o.currency, ['EUR'], 'Devise', 'EUR'),
      taxBasis: enumValue(o.taxBasis, ['HT', 'TTC', 'unknown'], 'Base fiscale', 'unknown'), vatRate: nullable(o.vatRate, 'TVA', 0, 100), priceKind: enumValue(o.priceKind, ['current', 'historical', 'unknown'], 'État du prix', 'unknown'),
      availability: enumValue(o.availability, ['available', 'unavailable', 'unknown', 'not_sold'], 'Disponibilité', 'unknown'), stock: nullable(o.stock, 'Stock colis', 0, 1e9, true), stockKey: text(o.stockKey, 'Réserve partagée', 200),
      availableDay: nullable(o.availableDay, 'Jour disponibilité', 0, 36500, true), deliveryDays: nullable(o.deliveryDays, 'Délai livraison', 0, 36500, true), deliveryGroup: text(o.deliveryGroup, 'Groupe livraison', 200),
      validUntilDay: nullable(o.validUntilDay, 'Validité offre', 0, 36500, true), sourceText: text(o.sourceText, 'Source offre'), sourceDate: date(o.sourceDate, 'Date source', true), version: number(o.version ?? 1, 'Version', 1, 1e9, true), conditionsText: text(o.conditionsText, 'Conditions particulières') };
  });
  unique(offers, 'Offres'); const offerIds = new Set(offers.map(x => x.id));
  const items = input.items.map(n => {
    const row = { id: id(n.id, 'Besoin'), name: text(n.name, 'Nom besoin', 500), productKey: id(n.productKey, 'Identité besoin'), demand: number(n.demand, 'Quantité besoin'), unit: enumValue(n.unit, UNITS, 'Unité besoin', 'sale_unit'), family: text(n.family, 'Famille', 200), deadline: number(n.deadline, 'Délai besoin', 0, 36500, true),
      requirementsText: text(n.requirementsText, 'Exigences'), substitution: enumValue(n.substitution, ['forbidden', 'allowed', 'approval'], 'Substitution', 'forbidden'), formatPolicy: enumValue(n.formatPolicy, ['flexible', 'required'], 'Politique format', 'flexible'), requiredFormat: text(n.requiredFormat, 'Format requis', 200), maxSurplus: number(n.maxSurplus ?? 0, 'Surplus autorisé'), allowPartial: n.allowPartial === true,
      preferredSupplier: text(n.preferredSupplier, 'Fournisseur préféré', 150), requiredSupplier: text(n.requiredSupplier, 'Fournisseur imposé', 150), lockedOffer: text(n.lockedOffer, 'Offre imposée', 150), excludedOffers: Array.isArray(n.excludedOffers) ? [...new Set(n.excludedOffers.map(x => id(x, 'Offre exclue')))] : [] };
    for (const sid of [row.preferredSupplier, row.requiredSupplier]) if (sid && !supplierIds.has(sid)) throw new Error('Fournisseur du besoin inconnu.');
    for (const oid of [row.lockedOffer, ...row.excludedOffers]) if (oid && !offerIds.has(oid)) throw new Error('Offre du besoin inconnue.');
    return row;
  });
  unique(items, 'Besoins'); const needIds = new Set(items.map(x => x.id)), seen = new Set();
  const compatibilities = input.compatibilities.map(c => {
    if (!needIds.has(c.needId) || !offerIds.has(c.offerId)) throw new Error('Lien de compatibilité inconnu.');
    const key = JSON.stringify([c.needId, c.offerId]); if (seen.has(key)) throw new Error('Lien de compatibilité dupliqué.'); seen.add(key);
    return { needId: c.needId, offerId: c.offerId, kind: enumValue(c.kind, ['exact', 'alternative'], 'Type de correspondance'), decision: enumValue(c.decision, ['accepted', 'pending', 'rejected'], 'Décision technique'), note: text(c.note, 'Preuve compatibilité') };
  });
  const max = Math.max(1, suppliers.length), rules = input.rules || {};
  return { format: FORMAT, title: text(input.title, 'Titre', 500), asOf: date(input.asOf, 'Date scénario'), items, suppliers, offers, compatibilities,
    rules: { maxSuppliers: number(rules.maxSuppliers ?? max, 'Maximum fournisseurs', 1, max, true), maxSuppliersPerItem: number(rules.maxSuppliersPerItem ?? max, 'Maximum fournisseurs par besoin', 1, max, true) } };
}
