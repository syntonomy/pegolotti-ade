/** Deterministic CPU-work accounting. Worker clocks do not advance during
 * synchronous code, so elapsed time is only an additional local stop signal. */
const integer=(value,fallback)=>Number.isSafeInteger(value)&&value>0?Math.min(value,100_000_000):fallback;
export function createOpportunityWorkBudgetV43({maxVisits=200000,maxPlanVisitsPerNeed=100000,needCount=1,limits={}}={}){
 const defaults={allocationVisits:Math.min(2_000_000,maxPlanVisitsPerNeed*Math.max(1,needCount)),searchSteps:Math.min(4_000_000,maxVisits*8),evaluations:maxVisits,quotes:maxVisits,paretoComparisons:Math.min(2_000_000,maxVisits*8)};
 const configured=Object.fromEntries(Object.entries(defaults).map(([key,value])=>[key,integer(limits?.[key],value)])),used=Object.fromEntries(Object.keys(defaults).map(key=>[key,0])),exhausted=new Set();
 return {consume(key,amount=1){if(!Object.hasOwn(used,key))throw TypeError('Unité de recherche inconnue : '+key);if(used[key]+amount>configured[key]){exhausted.add(key);return false;}used[key]+=amount;return true;},exhausted:key=>exhausted.has(key),snapshot:()=>({format:'opportunity-work-budget-v43',clockRequired:false,limits:{...configured},used:{...used},exhausted:[...exhausted],complete:exhausted.size===0})};
}
