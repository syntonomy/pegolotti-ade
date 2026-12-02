/** Preferences for a prepared basket. These never loosen physical limits. */
export const DECISION_OBJECTIVES_V28=['decision_cost','cash','time','suppliers','rfa'];
export function defaultOpportunityDecisionV28(){return {mode:'single',maxOptions:3,objective:'decision_cost',pickupPolicy:'inherit',maxExtraCostEur:null,maxExtraCostPercent:null,rfaGoals:[]};}
export function normalizeOpportunityDecisionV28(input){
 const settings=defaultOpportunityDecisionV28(),errors=[];
 if(input===undefined)return {settings,errors};
 if(!input||typeof input!=='object'||Array.isArray(input))return {settings,errors:['decision : objet attendu.']};
 // Old snapshots must keep their original normalized shape: introducing a
 // percentage field would change replay fingerprints and reinterpret euros.
 if(!Object.prototype.hasOwnProperty.call(input,'maxExtraCostPercent'))delete settings.maxExtraCostPercent;
 else if(input.maxExtraCostPercent===null)settings.maxExtraCostPercent=null;
 else if(typeof input.maxExtraCostPercent==='number'&&Number.isFinite(input.maxExtraCostPercent)&&input.maxExtraCostPercent>=0)settings.maxExtraCostPercent=input.maxExtraCostPercent;
 else errors.push('decision.maxExtraCostPercent : pourcentage positif ou null attendu.');
 for(const [key,values]of Object.entries({mode:['single','compare'],objective:DECISION_OBJECTIVES_V28,pickupPolicy:['inherit','forbidden','ask','allowed']})){
  if(input[key]!==undefined){if(values.includes(input[key]))settings[key]=input[key];else errors.push(`decision.${key} : valeur inconnue.`);}
 }
 if(input.maxOptions!==undefined){if(Number.isInteger(input.maxOptions)&&input.maxOptions>=1&&input.maxOptions<=5)settings.maxOptions=input.maxOptions;else errors.push('decision.maxOptions : entier de 1 à 5 attendu.');}
 if(input.maxExtraCostEur!==undefined&&input.maxExtraCostEur!==null){if(typeof input.maxExtraCostEur==='number'&&Number.isFinite(input.maxExtraCostEur)&&input.maxExtraCostEur>=0)settings.maxExtraCostEur=input.maxExtraCostEur;else errors.push('decision.maxExtraCostEur : montant positif ou null attendu.');}
 if(input.rfaGoals!==undefined){
  if(!Array.isArray(input.rfaGoals))errors.push('decision.rfaGoals : liste attendue.');
  else {const seen=new Set();for(const row of input.rfaGoals){
   if(!row||typeof row.supplierId!=='string'||!row.supplierId||seen.has(row.supplierId)){errors.push('decision.rfaGoals : fournisseur requis et unique.');continue;}
   seen.add(row.supplierId);const valid=value=>typeof value==='number'&&Number.isFinite(value)&&value>=0;
   if(!valid(row.targetTurnoverEur)||row.futureEligibleEur!=null&&!valid(row.futureEligibleEur)){errors.push(`Objectif RFA ${row.supplierId} : montants positifs requis.`);continue;}
   settings.rfaGoals.push({supplierId:row.supplierId,targetTurnoverEur:row.targetTurnoverEur,futureEligibleEur:row.futureEligibleEur??null});
  }}
 }
 return {settings,errors};
}
