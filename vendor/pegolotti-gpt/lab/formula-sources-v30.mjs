/** Source citations for generated supplier clauses. Offer fingerprints cover
 * the whole current object; quotations must occur in one literal text field. */
import {registrySourceFingerprintV9} from './workflow-formulas-v9.mjs';
const fields=['name','description','packText','sourceText','conditionsText'];
const texts=value=>typeof value==='string'?[value]:fields.map(key=>value?.[key]).filter(value=>typeof value==='string');
export function formulaSourcesV30(scenario,supplierId){
 const supplier=scenario?.suppliers?.find(row=>row.id===supplierId);
 return Object.fromEntries([...(supplier?[[supplier.id,supplier.agreementText||'']]:[]),...(scenario?.offers||[]).filter(row=>row.supplierId===supplierId).map(row=>[row.id,row])]);
}
export function formulaSourceTextV30(value){return texts(value).join('\n');}
export function validFormulaSourceRefV30(ref,sources){
 return !!ref&&Object.hasOwn(sources,ref.sourceId)&&ref.sourceFingerprint===registrySourceFingerprintV9(sources[ref.sourceId])&&typeof ref.quote==='string'&&!!ref.quote.trim()&&texts(sources[ref.sourceId]).some(text=>text.includes(ref.quote));
}
