/** Basket preparation only. The LLM reads clauses into the existing commercial
 * contract; prices and financial arithmetic belong to the V7 interpreter. */
import { buildProgramPrompt, buildProgramSchema, commercialCatalogueTaxonomy, commercialContextV11, normalizeCommercialWorkspace, validateCommercialProgram, quoteProgramBasket, combineProgramQuotesV11, createProgramQuoterV11 } from './commercial-program-v7.mjs';
import { registrySourceFingerprintV9 } from './workflow-formulas-v9.mjs';

const clone = value => JSON.parse(JSON.stringify(value));
const TOTAL_FIELDS = ['gross_eur', 'discount_eur', 'shipping_eur', 'cash_eur', 'deferred_credit_eur', 'incremental_rebate_eur', 'economic_eur'];
const CONSTRAINT_CODES = new Set(['minimum', 'line_multiple', 'line_minimum', 'max_references']);

function sources(data, supplierId) {
  const scenario = data?.scenario;
  if (!scenario || !Array.isArray(scenario.suppliers) || !Array.isArray(scenario.offers)) throw new TypeError('Sources magasin attendues.');
  const supplier = scenario.suppliers.find(value => value.id === supplierId);
  if (!supplier) throw new TypeError('Fournisseur absent des sources : ' + supplierId);
  const offers = scenario.offers.filter(offer => offer.supplierId === supplierId);
  const workspace = normalizeCommercialWorkspace(data.commercialWorkspace, scenario);
  if (data.invoiceContext?.current === false) throw new TypeError('Rapport factures absent ou périmé.');
  const { report, declared } = commercialContextV11(data.invoiceContext, supplierId);
  return { scenario, supplier, offers, workspace, report, declared };
}

/** Bind interpretations to the exact commercial inputs, not to future order
 * quantities or current prices: changing a price requires repricing, not
 * rereading an unchanged percentage clause. */
export function conditionSourceKeyV11(data, supplierId) {
  const { supplier, offers, workspace, report, declared } = sources(data, supplierId);
  const localIds = new Set(offers.map(offer => offer.id));
  return registrySourceFingerprintV9({ format: 'condition-read-v11', supplier,
    offerConditions: offers.map(offer => ({ offerId: offer.id, conditionsText: offer.conditionsText ?? '' })).sort((a, b) => a.offerId.localeCompare(b.offerId)),
    workspace: { buyer: workspace.buyer, taxonomy: commercialCatalogueTaxonomy(workspace, supplierId, localIds), offerFacts: workspace.offerFacts.filter(fact => localIds.has(fact.offerId)).map(({offerId,tags,tagsKnown})=>({offerId,tags,tagsKnown})) },
    invoiceReport: report, ...(declared ? { calculationScope: 'current_purchase' } : {}), ...(declared?.paymentDays !== undefined ? { declaredPaymentDays: declared.paymentDays } : {}) });
}

export function buildConditionReadV11(data, supplierId) {
  const { supplier, offers, workspace, report } = sources(data, supplierId);
  const purpose = 'MISSION : préparer les paniers du client, sans passer de commande. Les produits, références fournisseur, conditionnements, quantités, catégories, dates et paramètres acheteur existent déjà dans l’application. Tu ne crées aucun champ métier ni schéma d’application. Lis uniquement les conditions en texte libre et représente-les dans le contrat commercial ci-dessous. Le calculateur effectuera les calculs et l’algorithme recherchera les répartitions. Une véritable donnée inconnue reste explicitement inconnue.\n';
  return { prompt: purpose + buildProgramPrompt(supplier, offers, workspace, report), schema: buildProgramSchema(supplierId), sourceKey: conditionSourceKeyV11(data, supplierId) };
}

export function validateConditionReadV11(payload, data, supplierId) {
  try {
    const { supplier, offers, workspace, report, declared } = sources(data, supplierId);
    return { ...validateCommercialProgram(payload, supplier, offers, workspace, report, declared), sourceKey: conditionSourceKeyV11(data, supplierId) };
  } catch (error) {
    return { supported: false, program: null, semanticFidelityVerified: false, sourceKey: null, violations: [{ code: 'sources', message: error.message }] };
  }
}

function unpriced(messages, commercialQuote = null, constraintFailures = []) {
  return { totals: Object.fromEntries(TOTAL_FIELDS.map(field => [field, null])), traces: commercialQuote?.trace ?? [], unresolved: [...new Set(messages)], constraintFailures,
    pricingScope: 'unpriced_commercial_conditions', commercialComplete: false, semanticFidelityVerified: false, commercialQuote };
}

/** Reprice from native catalogue values. A line's claimed gross_eur is never
 * used as a price, and a missing interpretation never becomes a zero discount. */
export function quoteCommercialBasketV11(lines, data, config = {}) {
  if (!Array.isArray(lines)) return unpriced(['Lignes de panier attendues.']);
  try {
    const scenario = data?.scenario;
    if (!scenario || !Array.isArray(scenario.offers)) return unpriced(['Sources magasin attendues.']);
    const used = new Set(), programs = {}, unresolved = [], entries = data.registry?.commercialPrograms ?? [];
    for (const line of lines) {
      const offer = scenario.offers.find(value => value.id === line?.offerId);
      if (!offer || line.supplierId !== offer.supplierId) return unpriced(['Référence ou fournisseur de ligne incohérent.']);
      used.add(offer.supplierId);
    }
    for (const supplierId of used) {
      const sourceKey = conditionSourceKeyV11(data, supplierId);
      const matches = entries.filter(entry => entry.supplierId === supplierId && entry.sourceKey === sourceKey);
      const entry = matches.at(-1);
      if (!entry?.program) { unresolved.push('Conditions non lues ou périmées : ' + supplierId); continue; }
      const checked = validateConditionReadV11(entry.program, data, supplierId);
      if (!checked.supported) { unresolved.push(...checked.violations.map(issue => supplierId + ' : ' + issue.message)); continue; }
      programs[supplierId] = checked.program;
    }
    if (unresolved.length) return unpriced(unresolved);
    const payload = { orders: lines.map((line, index) => ({ id: 'PREP-' + index, offer: line.offerId, packs: line.packs, deliveryDay: line.deliveryDay })),
      allocations: lines.map((line, index) => ({ need: line.needId, order: 'PREP-' + index, quantity: line.quantity })) };
    const commercialQuote = quoteProgramBasket(payload, scenario, programs, data.commercialWorkspace, data.invoiceContext);
    const constraintFailures = (commercialQuote.violations ?? []).filter(issue => CONSTRAINT_CODES.has(issue.code)).map(issue => issue.message + (issue.supplier ? ' [' + issue.supplier + ']' : ''));
    if (!commercialQuote.totals) return unpriced((commercialQuote.violations ?? []).map(issue => issue.message), commercialQuote, constraintFailures);
    const otherFailures = (commercialQuote.violations ?? []).filter(issue => !CONSTRAINT_CODES.has(issue.code));
    if (otherFailures.length) return unpriced(otherFailures.map(issue => issue.message), commercialQuote, constraintFailures);
    return { totals: { ...commercialQuote.totalsBreakdown, ...commercialQuote.totals }, traces: commercialQuote.trace, unresolved: [], constraintFailures,
      pricingScope: 'source_bound_commercial_programs', commercialComplete: true, semanticFidelityVerified: false, commercialQuote,
      method: 'native_commercial_interpreter_v7', decomposableBySupplier: true };
  } catch (error) { return unpriced([error.message]); }
}

/** Supplier-local quotation for memoized search. Exact totals are available in
 * commercialQuote.exactTotals; summing rounded supplier totals is insufficient. */
export function quoteSupplierCommercialV11(lines, data, supplierId, config = {}) {
  return quoteCommercialBasketV11(lines.filter(line => line.supplierId === supplierId), data, config);
}

export function combineCommercialQuotesV11(parts) {
  if (!Array.isArray(parts)) return unpriced(['Sous-paniers fournisseurs attendus.']);
  const unresolved = parts.flatMap(part => part?.unresolved ?? []), constraintFailures = parts.flatMap(part => part?.constraintFailures ?? []);
  if (parts.some(part => part?.commercialComplete !== true)) return unpriced([...unresolved, 'Au moins un sous-panier reste non chiffré.'], null, constraintFailures);
  try {
    const commercialQuote = combineProgramQuotesV11(parts.map(part => part.commercialQuote));
    return { totals: { ...commercialQuote.totalsBreakdown, ...commercialQuote.totals }, traces: commercialQuote.trace, unresolved: [], constraintFailures,
      pricingScope: 'source_bound_commercial_programs', commercialComplete: true, semanticFidelityVerified: false, commercialQuote,
      method: 'native_commercial_interpreter_v7', decomposableBySupplier: true };
  } catch (error) { return unpriced([error.message], null, constraintFailures); }
}

/** Snapshot-owned fast quoter for nonlinear supplier patterns. */
export function createCommercialQuoterV11(data,config={}) {
 const snapshot=clone(data),programs={},sourceIssues={};
 for(const supplier of snapshot.scenario.suppliers){
  try{const key=conditionSourceKeyV11(snapshot,supplier.id),entry=(snapshot.registry?.commercialPrograms||[]).filter(e=>e.supplierId===supplier.id&&e.sourceKey===key).at(-1),checked=validateConditionReadV11(entry?.program,snapshot,supplier.id);
   if(checked.supported)programs[supplier.id]=checked.program;else sourceIssues[supplier.id]=checked.violations.map(v=>v.message);
  }catch(e){sourceIssues[supplier.id]=[e.message];}
 }
 const native=createProgramQuoterV11(snapshot.scenario,programs,snapshot.commercialWorkspace,snapshot.invoiceContext),offers=new Map(snapshot.scenario.offers.map(o=>[o.id,o]));
 const quote=lines=>{
  const used=new Set();for(const l of lines){if(offers.get(l.offerId)?.supplierId!==l.supplierId)return unpriced(['Référence ou fournisseur incohérent.']);used.add(l.supplierId);}
  const missing=[...used].filter(id=>!programs[id]);if(missing.length)return unpriced(missing.flatMap(id=>['Conditions non lues ou périmées : '+id,...(sourceIssues[id]||[])]));
  const result=native({orders:lines.map((l,i)=>({id:'PREP-'+i,offer:l.offerId,packs:l.packs,deliveryDay:l.deliveryDay})),allocations:lines.map((l,i)=>({need:l.needId,order:'PREP-'+i,quantity:l.quantity}))});
  const failures=(result.violations||[]).filter(v=>CONSTRAINT_CODES.has(v.code)).map(v=>v.message+(v.supplier?' ['+v.supplier+']':'')),other=(result.violations||[]).filter(v=>!CONSTRAINT_CODES.has(v.code));
  if(!result.totals||other.length)return unpriced((result.violations||[]).map(v=>v.message),result,failures);
  return {totals:{...result.totalsBreakdown,...result.totals},traces:result.trace,unresolved:[],constraintFailures:failures,pricingScope:'source_bound_commercial_programs',commercialComplete:true,semanticFidelityVerified:false,commercialQuote:result,decomposableBySupplier:true};
 };
 quote.supplier=(lines,supplierId)=>quote(lines.filter(l=>l.supplierId===supplierId));quote.combine=combineCommercialQuotesV11;
 return quote;
}
