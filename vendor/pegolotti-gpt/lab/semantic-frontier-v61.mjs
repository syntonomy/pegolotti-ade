/** Numerical dominance is meaningful only inside the same unresolved business
 * alternative. This partition never approves a product, relaxes a hard control,
 * or expands a configured search/candidate limit. No tasks means no hot-path
 * signature work and the existing numerical algorithm remains unchanged. */
const kinds=new Set(['pack_usage','substitution_fit','clause_scope','source_conflict']);
const rows=value=>Array.isArray(value)?value:[];
const ids=values=>[...new Set(values.filter(value=>typeof value==='string'&&value))].sort();
const needFor=line=>line?.needId||line?.need;
const offerFor=line=>line?.offerId||line?.referenceId||line?.offer;
const supplierFor=line=>line?.supplierId||line?.supplier_id||line?.supplier;

export function createSemanticFrontierV61(data={}){
 const raw=rows(data.registry?.businessAmbiguitiesV61);
 if(!raw.length)return null;
 const needs=new Set(rows(data.scenario?.items).map(row=>row.id));
 const offers=new Map(rows(data.scenario?.offers).map(row=>[row.id,row]));
 const suppliers=new Set(rows(data.scenario?.suppliers).map(row=>row.id));
 const tasks=raw.filter(task=>task&&kinds.has(task.kind||task.semanticKind)&&typeof task.question==='string'&&task.question.trim()&&task.resolved!==true&&task.enabled!==false&&task.active!==false&&!['resolved','disabled','rejected','superseded','archived'].includes(task.status)).map((task,index)=>{
  const refs=rows(task.sourceRefs).map(ref=>ref.sourceId||ref.needId||ref.offerId||ref.supplierId);
  const needIds=ids([task.needId,...rows(task.needIds),...refs.filter(id=>needs.has(id))]);
  const offerIds=ids([task.offerId,...rows(task.offerIds),...refs.filter(id=>offers.has(id))]);
  const supplierIds=ids([task.supplierId,...rows(task.supplierIds),...refs.filter(id=>suppliers.has(id))]);
  return {id:task.id||'business-task-'+index,kind:task.kind||task.semanticKind,needIds:new Set(needIds),offerIds:new Set(offerIds),supplierIds:new Set(supplierIds)};
 }).filter(task=>task.needIds.size||task.offerIds.size||task.supplierIds.size);
 if(!tasks.length)return null;
 const cached=new WeakMap();
 const signature=value=>{
  const lines=Array.isArray(value)?value:rows(value?.lines);
  if(cached.has(lines))return cached.get(lines);
  const key=JSON.stringify(tasks.map(task=>[task.id,ids(lines.filter(line=>task.needIds.size?task.needIds.has(needFor(line)):task.offerIds.size?task.offerIds.has(offerFor(line)):task.supplierIds.has(supplierFor(line))).map(line=>JSON.stringify([needFor(line),offerFor(line),supplierFor(line),...(task.kind==='clause_scope'?[line.fulfillment||line.fulfillmentMode||'delivery',line.deliveryDay??null,line.packs??null]:[])])))]));
  cached.set(lines,key);return key;
 };
 return {signature,taskIds:tasks.map(task=>task.id),taskCount:tasks.length};
}

/** Reserve one numerically best representative for each semantic signature,
 * up to the existing explicit limit. Report omissions instead of pretending
 * every semantic alternative survived an insufficient candidate budget. */
export function semanticRepresentativesV61(frontier,candidates,{limit,compare,stage,onBound}={}){
 if(!frontier||!candidates.length)return [];
 const sorted=[...candidates].sort(compare),bySignature=new Map();
 for(const candidate of sorted){const signature=frontier.signature(candidate);if(!bySignature.has(signature))bySignature.set(signature,candidate);}
 const capacity=Math.max(0,Number.isSafeInteger(limit)?limit:sorted.length),selected=[...bySignature.values()].slice(0,capacity);
 if(bySignature.size>capacity)onBound?.({stage,limit:capacity,signatureCount:bySignature.size,retainedSignatureCount:selected.length,omittedSignatureCount:bySignature.size-selected.length,reason:'configured_limit_cannot_retain_every_semantic_alternative'});
 return selected;
}
