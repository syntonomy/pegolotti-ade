/** Source-bound generated expressions share the native supplier quotation
 * boundary. This is interpreted JSON, never arbitrary generated code. */
import {evaluateFormulaV9,evaluateRegistryV9,registrySourceFingerprintV9} from './workflow-formulas-v9.mjs';
import {formulaSourcesV30,formulaSourceTextV30,validFormulaSourceRefV30} from './formula-sources-v30.mjs';
const clone=v=>structuredClone(v),finite=v=>typeof v==='number'&&Number.isFinite(v);
// Use the interpreter's decimal rationals at monetary boundaries too. A binary
// sum or EPSILON adjustment before round would already lose values such as
// 10.075, and negative economic credits need the same half-away-from-zero rule.
const arithmetic=(op,...args)=>evaluateFormulaV9({op,args});
const sumValues=values=>evaluateFormulaV9({op:'sum',rows:{op:'literal',value:values}});
const money=v=>arithmetic('round',v,2);
const targets=new Set(['rows','computed','constraint','discount_eur','shipping_eur','deferred_credit_eur','incremental_rebate_eur']);
function definitions(data,id){const texts=formulaSourcesV30(data.scenario,id);return (data.registry?.definitions||[]).filter(d=>d.status==='active'&&d.supplierId===id&&targets.has(d.target)&&d.sourceRefs?.length&&d.sourceRefs.every(r=>validFormulaSourceRefV30(r,texts)));}
export function hasDynamicSupplierV30(data,id){const fingerprint=registrySourceFingerprintV9(data.scenario.suppliers.find(s=>s.id===id)?.agreementText||'');return definitions(data,id).some(d=>d.coverage==='complete')&&!(data.registry?.definitions||[]).some(d=>d.supplierId===id&&d.sourceRefs?.some(r=>r.sourceId===id&&r.sourceFingerprint===fingerprint)&&(d.status==='ambiguous'||d.status==='active'&&!targets.has(d.target)))&&!(data.registry?.readings||[]).some(r=>r.supplierId===id&&r.sourceFingerprint===fingerprint&&r.status!=='superseded'&&r.unresolved?.length);}
function date(asOf,days){const d=new Date(asOf+'T00:00:00Z');if(!Number.isFinite(d.valueOf())||!Number.isSafeInteger(days)||days<0||days>36500)return null;while(days){d.setUTCDate(d.getUTCDate()+1);if(![0,6].includes(d.getUTCDay()))days--;}return d.toISOString().slice(0,10);}
export function quoteDynamicSupplierV30(lines,data,supplierId,{excludeDefinitionIds=[]}={}){
 const violations=[],trace=[],fail=message=>({totals:null,violations:[...violations,{code:'dynamic_formula',message}],trace});
 if(!hasDynamicSupplierV30(data,supplierId))return fail('Formules complètes et actuelles absentes pour '+supplierId);
 const raw=formulaSourcesV30(data.scenario,supplierId),sourceFingerprints=Object.fromEntries(Object.entries(raw).map(([id,v])=>[id,registrySourceFingerprintV9(v)])),sourceTexts=Object.fromEntries(Object.entries(raw).map(([id,v])=>[id,formulaSourceTextV30(v)]));
 const report=data.invoiceContext?.reports?.find(r=>r.supplier===supplierId),defs=definitions(data,supplierId).filter(d=>!excludeDefinitionIds.includes(d.id)),calculated={},totals={gross_eur:sumValues(lines.map(l=>l.gross_eur)),discount_eur:0,shipping_eur:0,deferred_credit_eur:0,incremental_rebate_eur:0};
 let rows=lines.map((l,i)=>({...l,fulfillment:l.fulfillment||'delivery',order:'O'+i,category:data.commercialWorkspace?.offerFacts?.find(f=>f.offerId===l.offerId)?.tags||[],receiptDate:date(data.scenario.asOf,l.deliveryDay),net_eur:l.gross_eur}));
 for(const definition of defs){
  const sum=key=>sumValues(rows.map(l=>l[key])),context={rows,calculated,gross_eur:sum('gross_eur'),net_eur:sum('net_eur'),params:clone(definition.parameters||{}),custom:{},buyer:data.commercialWorkspace?.buyer||{},paymentDays:data.commercialWorkspace?.buyer?.paymentDays??null,horizonDays:data.commercialWorkspace?.buyer?.horizonDays??null,history:report?{...report,...report.totals}:null,asOf:data.scenario.asOf,sourceFingerprints,sourceTexts};
  let result;try{result=evaluateRegistryV9({...data.registry,definitions:[definition]},context);}catch(e){return fail(e.message);}
  trace.push({definitionId:definition.id,...result});if(!result.complete)return fail('Expression non calculable : '+definition.id+' '+JSON.stringify(result.unresolved));
  const value=result.values[definition.id];calculated[definition.id]=value;
  if(definition.target==='computed')continue;
  if(definition.target==='constraint'){if(value!==true)violations.push({code:'dynamic_constraint',message:definition.id});continue;}
  if(definition.target==='rows'){
   if(!Array.isArray(value)||value.length!==rows.length||value.some((v,i)=>Object.keys(rows[i]).some(k=>k!=='net_eur'&&JSON.stringify(v[k])!==JSON.stringify(rows[i][k]))||!finite(v.net_eur)||v.net_eur<0||v.net_eur>rows[i].net_eur))return fail('Transformation physique ou remise de lignes invalide.');
   totals.discount_eur=arithmetic('add',totals.discount_eur,arithmetic('sub',sum('net_eur'),sumValues(value.map(l=>l.net_eur))));rows=value;
  }else{if(!finite(value)||value<0)return fail('Montant dynamique négatif ou inconnu.');
   if(definition.target==='discount_eur'&&value){const before=sum('net_eur');if(value>before||before<=0)return fail('Remise supérieure à son assiette courante.');rows=rows.map(l=>({...l,net_eur:evaluateFormulaV9({op:'div',args:[{op:'mul',args:[l.net_eur,{op:'sub',args:[before,value]}]},before]})}));}
   totals[definition.target]=arithmetic('add',totals[definition.target],value);
  }
 }
 const lineNet=sumValues(rows.map(l=>l.net_eur)),unallocated=arithmetic('sub',lineNet,arithmetic('sub',totals.gross_eur,totals.discount_eur));
 // Monetary aggregate discounts are allocated once for freight, tax and RFA
 // metrics. Expressions must specify their own successive bases explicitly.
 if(unallocated<-.000001)return fail('Remises supérieures aux marchandises.');
 if(unallocated>0){if(lineNet<=0)return fail('Assiette de répartition absente.');rows=rows.map(l=>({...l,net_eur:evaluateFormulaV9({op:'div',args:[{op:'mul',args:[l.net_eur,{op:'sub',args:[lineNet,unallocated]}]},lineNet]})}));}
 const net=arithmetic('sub',totals.gross_eur,totals.discount_eur),cash=arithmetic('add',net,totals.shipping_eur),economic=evaluateFormulaV9({op:'sub',args:[{op:'sub',args:[cash,totals.deferred_credit_eur]},totals.incremental_rebate_eur]});
 if(net<0||violations.length)return fail('Contrainte ou assiette commerciale non satisfaite.');
 const history=report?.totals?.eligibleTurnoverHt??0,before=report?.totals?.earnedRebateHt??0,amount=totals.incremental_rebate_eur,cashFlows=[];
 for(const target of ['incremental_rebate_eur','deferred_credit_eur'])for(const d of defs.filter(d=>d.target===target&&calculated[d.id]>0)){
  const f=d.cashFlow,when=typeof f?.date==='string'?Date.parse(f.date+'T00:00:00Z'):NaN,asOf=Date.parse(data.scenario.asOf+'T00:00:00Z'),horizon=data.commercialWorkspace?.buyer?.horizonDays;
  if(!f||!/^\d{4}-\d{2}-\d{2}$/.test(f.date)||!finite(when)||new Date(when).toISOString().slice(0,10)!==f.date||when<asOf||!Number.isSafeInteger(horizon)||when>asOf+horizon*86400000||typeof f.certain!=='boolean'||f.includedInEconomic!==true||!f.certain)return fail('Échéance certaine et inclusion économique non établies : '+d.id);
  cashFlows.push({supplier:supplierId,kind:target==='incremental_rebate_eur'?'incremental_rebate':'deferred_credit',amountEur:calculated[d.id],certain:f.certain,includedInEconomic:f.includedInEconomic,date:f.date,reason:'Source-bound generated expression; explicit dated flow.'});
 }
 return {totals:{...Object.fromEntries(Object.entries(totals).map(([k,v])=>[k,money(v)])),cash_eur:money(cash),economic_eur:money(economic)},totalsBreakdown:{...totals},perSupplier:{[supplierId]:{historyEur:history,netGoodsEur:net,rebateBeforeEur:before,rebateAfterEur:arithmetic('add',before,amount),lines:rows.map(l=>({order:l.order,offer:l.offerId,netEur:l.net_eur}))}},cashFlows,violations,trace,semanticFidelityVerified:false,pricingMethod:'source_bound_generated_expression_v30'};
}
