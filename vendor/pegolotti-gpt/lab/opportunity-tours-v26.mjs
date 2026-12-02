/** Small deterministic routing laboratory. No geodesic distance is substituted
 * for a prepared road leg, and every tour starts and ends at the customer. */
import {locationFingerprintV25} from './opportunity-settings-v25.mjs';
import {decimalAddV25} from './opportunity-logistics-v25.mjs';

const finite=value=>typeof value==='number'&&Number.isFinite(value);
const known=value=>finite(value)&&value>=0;
const sum=values=>values.reduce((total,value)=>decimalAddV25(total,value),0);
function fraction(value){const [coefficient,exponent='0']=String(value).toLowerCase().split('e'),[whole,decimal='']=coefficient.split('.');let numerator=BigInt(whole+decimal),scale=decimal.length-Number(exponent);if(scale<0){numerator*=10n**BigInt(-scale);scale=0;}return {numerator,denominator:10n**BigInt(scale)};}
function roundedProduct(values,divisor=1){let numerator=1n,denominator=BigInt(divisor);for(const value of values){const part=fraction(value);numerator*=part.numerator;denominator*=part.denominator;}return Number((numerator*100n*2n+denominator)/(2n*denominator))/100;}
const cents=value=>Math.round(value*100);
const totals=rows=>({cashTransportCost:sum(rows.map(row=>row.cashTransportCost)),economicTransportCost:sum(rows.map(row=>row.economicTransportCost)),timeValueCost:sum(rows.map(row=>row.timeValueCost)),decisionTransportCost:sum(rows.map(row=>row.decisionTransportCost)),timeMinutes:sum(rows.map(row=>row.timeMinutes))});
const identity=row=>(row.parts?row.parts.flatMap(part=>part.tours):row.tours??[row]).map(tour=>tour.supplierIds.join('→')).join('|');
const canonical=value=>Array.isArray(value)?'['+value.map(canonical).join(',')+']':value&&typeof value==='object'?'{'+Object.keys(value).filter(key=>value[key]!==undefined).sort().map(key=>JSON.stringify(key)+':'+canonical(value[key])).join(',')+'}':JSON.stringify(value);
export function evaluatePickupTourPlanV28({settings,pickups=[],routingPlan}={}){
 try{const result=calculatePickupToursV28({settings,pickups,providedPlan:routingPlan});return {valid:result.issues.length===0&&!!result.alternatives[0],routingPlan:result.alternatives[0]??null,issues:result.issues,warnings:result.warnings,searchInvoked:false};}
 catch(error){return {valid:false,routingPlan:null,issues:[{kind:'blocked',code:'invalid_pickup_plan',message:String(error?.message??error)}],warnings:[],searchInvoked:false};}
}

/** Enumerate directed tours and their partitions for each reception date.
 * Returns a Pareto frontier in decision cost and, when enabled, real cash.
 * Pickup permission/distance eligibility is also checked by the caller before
 * replacing a supplier's independent transport quote with these tour costs. */
export function planSharedPickupToursV26(options={}){return calculatePickupToursV28(options);}
function calculatePickupToursV28({settings,pickups=[],maxStopsExact=8,maxAlternatives=128,maxHeuristicEvaluations=20000,providedPlan=undefined,preserveMetrics=[]}={}){
 const logistics=settings?.logistics??{},issues=[],warnings=[],missing=new Set();let searchComplete=true;
 const warning=(code,message,extra={})=>{const key=JSON.stringify([code,extra]);if(!missing.has(key)){missing.add(key);warnings.push({code,message,...extra});}};
 const fail=(code,message,extra={})=>issues.push({kind:'unknown',code,message,...extra});
 const sites=new Map((logistics.supplierSites??[]).map(site=>[site.supplierId,site])),siteFingerprints=new Map([...sites].map(([id,site])=>[id,locationFingerprintV25(site)])),routes=new Map((logistics.preparedRoutes??[]).map(route=>[route.supplierId,route]));
 const inter=new Map((logistics.interSupplierRoutes??[]).map(route=>[JSON.stringify([route.fromSupplierId,route.toSupplierId]),route]));
 const byDate=new Map();for(const pickup of pickups){if(!pickup?.supplierId){fail('invalid_pickup_supplier','Identifiant du fournisseur absent.');continue;}const date=pickup.date??null,key=JSON.stringify(date);if(!byDate.has(key))byDate.set(key,{date,ids:new Set()});byDate.get(key).ids.add(pickup.supplierId);}
 if(!byDate.size){
  const empty={parts:[],...totals([])};
  if(providedPlan!==undefined){if(!providedPlan||!Array.isArray(providedPlan.parts)||providedPlan.parts.length)fail('unexpected_pickup_plan','Aucun retrait ne justifie ce plan de tournée.');for(const field of Object.keys(totals([])))if(providedPlan?.[field]!==undefined&&providedPlan[field]!==0)fail('tour_value_mismatch',`Total ${field} modifié sur un plan sans retrait.`);}
  return {alternatives:issues.length?[]:[empty],searchComplete,issues,warnings};
 }
 if(!logistics.enabled||!logistics.pickupEnabled){fail('pickup_disabled','La comparaison logistique et le retrait doivent être activés.');return {alternatives:[],searchComplete,issues,warnings};}
 if(!known(logistics.fuelConsumptionLPer100Km)||!known(logistics.fuelPricePerL)||logistics.valueTimeEnabled&&!known(logistics.valuePerHour)){fail('missing_tour_cost_inputs','Consommation, prix du carburant et valeur horaire activée doivent être connus.');return {alternatives:[],searchComplete,issues,warnings};}
 const customerFingerprint=locationFingerprintV25(logistics.customer),direct=new Map();
 for(const {ids}of byDate.values())for(const id of ids){
  if(direct.has(id))continue;
  const site=sites.get(id),route=routes.get(id);let valid=true;
  if(!site?.address?.trim()||!logistics.customer?.address?.trim()||!route||route.customerFingerprint!==customerFingerprint||route.siteFingerprint!==siteFingerprints.get(id)){warning('stale_tour_direct_leg','Trajet client/fournisseur absent ou non rattaché aux adresses courantes.',{supplierId:id});valid=false;}
  if(!['outboundKm','returnKm','outboundMinutes','returnMinutes'].every(key=>known(route?.[key]))||!['parkingCost','waitMinutes','loadingMinutes','tollsCost'].every(key=>known(site?.[key]))){warning('incomplete_tour_direct_leg','Distances, durées et frais de retrait doivent être connus.',{supplierId:id});valid=false;}
  if(valid){
   const allocated=['outboundTollsCost','returnTollsCost'].filter(field=>known(route[field])).map(field=>route[field]),splitConsistent=allocated.every(value=>value<=site.tollsCost)&&(allocated.length<2||sum(allocated)===site.tollsCost);
   if(!splitConsistent)warning('inconsistent_direct_leg_tolls','La répartition des péages aller/retour contredit le total du trajet individuel ; elle ne peut pas servir à une tournée commune.',{supplierId:id});
   direct.set(id,{site,route,splitConsistent});
  }
 }
 const bounded=Number.isInteger(maxAlternatives)&&maxAlternatives>0?maxAlternatives:128;
 const wantCash=settings?.treasury?.enabled||preserveMetrics.includes('cash'),wantTime=preserveMetrics.includes('time');
 function frontier(rows){
  const dimensions=row=>[cents(row.decisionTransportCost),...(wantCash?[cents(row.cashTransportCost)]:[]),...(wantTime?[row.timeMinutes]:[])];
  const unique=new Map();for(const row of rows){const key=JSON.stringify(dimensions(row));const old=unique.get(key);if(!old||identity(row)<identity(old))unique.set(key,row);}
  const sorted=[...unique.values()].sort((a,b)=>cents(a.decisionTransportCost)-cents(b.decisionTransportCost)||cents(a.cashTransportCost)-cents(b.cashTransportCost)||identity(a).localeCompare(identity(b)));
  const answer=[];for(const row of sorted){const vector=dimensions(row);if(answer.some(old=>dimensions(old).every((value,index)=>value<=vector[index])))continue;for(let index=answer.length-1;index>=0;index--)if(vector.every((value,dimension)=>value<=dimensions(answer[index])[dimension]))answer.splice(index,1);answer.push(row);}
  if(answer.length>bounded){searchComplete=false;warning('tour_frontier_bounded',`La frontière de tournées est limitée à ${bounded} variantes ; aucune preuve exhaustive n’est annoncée.`);const selected=[answer[0],answer[answer.length-1]];for(let index=1;selected.length<bounded&&index<answer.length-1;index++)selected.push(answer[index]);return selected.slice(0,bounded);}
  return answer;
 }
 function tour(order,date){
  if(order.some(id=>!direct.has(id)))return null;
  const first=direct.get(order[0]),last=direct.get(order.at(-1)),legs=[];
  const directToll=(entry,field)=>!entry.splitConsistent?null:known(entry.route[field])?entry.route[field]:entry.site.tollsCost===0?0:null;
  if(order.length===1){legs.push({from:'customer',to:order[0],distanceKm:first.route.outboundKm,durationMinutes:first.route.outboundMinutes,tollsCost:first.route.outboundTollsCost??null,source:first.route.source},{from:order[0],to:'customer',distanceKm:first.route.returnKm,durationMinutes:first.route.returnMinutes,tollsCost:first.route.returnTollsCost??null,source:first.route.source});}
  else {
   const outboundTolls=directToll(first,'outboundTollsCost'),returnTolls=directToll(last,'returnTollsCost');
   if(outboundTolls==null||returnTolls==null){warning('missing_direct_leg_tolls','Les péages aller/retour doivent être distingués pour partager une tournée non gratuite.',{supplierIds:[order[0],order.at(-1)]});return null;}
   legs.push({from:'customer',to:order[0],distanceKm:first.route.outboundKm,durationMinutes:first.route.outboundMinutes,tollsCost:outboundTolls,source:first.route.source});
   for(let index=1;index<order.length;index++){
    const from=order[index-1],to=order[index],route=inter.get(JSON.stringify([from,to]));
    if(!route||!known(route.distanceKm)||!known(route.durationMinutes)||!known(route.tollsCost)||route.fromFingerprint!==siteFingerprints.get(from)||route.toFingerprint!==siteFingerprints.get(to)){warning('missing_inter_supplier_leg','Liaison routière dirigée absente, incomplète ou rattachée à d’anciennes adresses : cette tournée est écartée.',{fromSupplierId:from,toSupplierId:to});return null;}
    legs.push({from,to,distanceKm:route.distanceKm,durationMinutes:route.durationMinutes,tollsCost:route.tollsCost,source:route.source,calculatedAt:route.calculatedAt});
   }
   legs.push({from:order.at(-1),to:'customer',distanceKm:last.route.returnKm,durationMinutes:last.route.returnMinutes,tollsCost:returnTolls,source:last.route.source});
  }
  const distanceKm=sum(legs.map(leg=>leg.distanceKm)),drivingMinutes=sum(legs.map(leg=>leg.durationMinutes)),waitMinutes=sum(order.map(id=>sites.get(id).waitMinutes)),loadingMinutes=sum(order.map(id=>sites.get(id).loadingMinutes)),timeMinutes=sum([drivingMinutes,waitMinutes,loadingMinutes]);
  const fuelCost=roundedProduct([distanceKm,logistics.fuelConsumptionLPer100Km,logistics.fuelPricePerL],100),parkingCost=sum(order.map(id=>sites.get(id).parkingCost)),tollsCost=order.length===1?first.site.tollsCost:sum(legs.map(leg=>leg.tollsCost));
  const timeValueCost=logistics.valueTimeEnabled?roundedProduct([timeMinutes,logistics.valuePerHour],60):0,cashTransportCost=roundedProduct([sum([fuelCost,parkingCost,tollsCost])]);
  return {supplierIds:[...order],date,legs,distanceKm,drivingMinutes,waitMinutes,loadingMinutes,timeMinutes,fuelCost,parkingCost,tollsCost,timeValueCost,cashTransportCost,economicTransportCost:cashTransportCost,decisionTransportCost:sum([cashTransportCost,timeValueCost]),pickupPriceAdjustmentIncluded:false,costBasis:'Carburant, stationnement et péages TTC ; temps valorisé séparément. Un aller et retour client par tournée.'};
 }
 if(providedPlan!==undefined){
  const used=new Set(),expected=new Set([...byDate.values()].flatMap(({date,ids})=>[...ids].map(id=>JSON.stringify([date,id])))),parts=[];
  if(!providedPlan||!Array.isArray(providedPlan.parts)){fail('invalid_pickup_plan','Plan de retrait attendu avec une liste parts.');return {alternatives:[],searchComplete,issues,warnings};}
  const verifyValues=(provided,recomputed,fields,context)=>{for(const field of fields)if(provided[field]!==undefined&&canonical(provided[field])!==canonical(recomputed[field]))fail('tour_value_mismatch',`${context} : ${field} diffère des données routières et coûts recalculés.`,{field});};
  for(const part of providedPlan.parts){
   if(!part||!Array.isArray(part.tours)){fail('invalid_pickup_plan','Chaque partie du plan doit contenir les tournées.');continue;}
   const date=part.date??null,tours=[];
   for(const input of part.tours){
    const ids=input?.supplierIds;
    if(!Array.isArray(ids)||!ids.length||ids.some(id=>typeof id!=='string')||new Set(ids).size!==ids.length){fail('invalid_tour_stops','Arrêts distincts et identifiés requis pour une tournée.');continue;}
    if(input.date!==undefined&&input.date!==date){fail('tour_date_mismatch','La date de tournée diffère de sa réception.');continue;}
    if(ids.length>1&&!logistics.sharedToursEnabled){fail('shared_tours_forbidden','Les tournées communes ne sont pas autorisées.');continue;}
    let eligible=true;for(const id of ids){const key=JSON.stringify([date,id]);if(!expected.has(key)||used.has(key)){fail('pickup_plan_coverage','Un retrait est absent du panier, dupliqué ou placé sur une autre date.',{supplierId:id,date});eligible=false;}used.add(key);}
    if(!eligible)continue;
    const computed=tour(ids,date);if(!computed){fail('unverified_tour','Cette suite d’arrêts ne dispose pas de toutes ses liaisons routières et de ses frais connus.',{supplierIds:ids,date});continue;}
    verifyValues(input,computed,['legs','distanceKm','drivingMinutes','waitMinutes','loadingMinutes','timeMinutes','fuelCost','parkingCost','tollsCost','timeValueCost','cashTransportCost','economicTransportCost','decisionTransportCost','pickupPriceAdjustmentIncluded'],'Tournée');tours.push(computed);
   }
   const supplierIds=tours.flatMap(row=>row.supplierIds).sort(),computed={date,supplierIds,tours,...totals(tours),...(part.heuristic===true?{heuristic:true}:{})};
   if(part.supplierIds!==undefined&&canonical([...part.supplierIds].sort())!==canonical(supplierIds))fail('pickup_plan_coverage','La liste des fournisseurs de la partie ne correspond pas aux arrêts.');
   verifyValues(part,computed,Object.keys(totals([])),'Partie du plan');parts.push(computed);
  }
  for(const key of expected)if(!used.has(key))fail('pickup_plan_coverage','Un retrait du panier est absent du plan de tournée.',{pickup:JSON.parse(key)});
  const recomputed={parts,...totals(parts)};verifyValues(providedPlan,recomputed,Object.keys(totals([])),'Plan complet');
  return {alternatives:issues.length?[]:[recomputed],searchComplete:true,issues,warnings,scope:{routingEvaluationOnly:true,searchInvoked:false}};
 }
 let global=[{parts:[],...totals([])}];
 for(const {date,ids:set}of [...byDate.values()].sort((a,b)=>String(a.date).localeCompare(String(b.date)))){
  const ids=[...set].sort(),singletons=ids.map(id=>tour([id],date));
  if(singletons.some(row=>row==null)){fail('no_complete_pickup_partition','Au moins un retrait ne dispose pas de trajet individuel complet.',{date,supplierIds:ids.filter((id,index)=>singletons[index]==null)});return {alternatives:[],searchComplete,issues,warnings};}
  let parts;
  if(!logistics.sharedToursEnabled){
   parts=[{date,supplierIds:ids,tours:singletons,...totals(singletons)}];
  }else if(ids.length>maxStopsExact){
   // Directed Clarke–Wright style route merges. Every proposed orientation is
   // repriced with actual prepared legs, then only improving feasible merges
   // are accepted. Run both decision and cash objectives and retain all useful
   // intermediate partitions; the individual partition remains an alternative.
   searchComplete=false;
   warning('heuristic_shared_tours',`Au-delà de ${maxStopsExact} fournisseurs par date, recherche bornée par fusions de tournées dirigées ; l’optimalité globale n’est pas garantie.`,{date,stops:ids.length});
   const budget=Number.isInteger(maxHeuristicEvaluations)&&maxHeuristicEvaluations>0?maxHeuristicEvaluations:20000,cache=new Map(singletons.map(row=>[JSON.stringify(row.supplierIds),row]));let evaluations=0;
   const checkedTour=order=>{const key=JSON.stringify(order);if(cache.has(key))return cache.get(key);if(evaluations>=budget){warning('heuristic_tour_evaluation_limit',`Recherche heuristique limitée à ${budget} tournées évaluées pour cette date.`,{date});return null;}evaluations++;const row=tour(order,date);cache.set(key,row);return row;};
   const feasible=[{date,supplierIds:ids,tours:singletons,...totals(singletons),heuristic:true}];
   for(const objective of ['decisionTransportCost','cashTransportCost',...(wantTime?['timeMinutes']:[])]){
    let current=[...singletons];
    while(current.length>1&&evaluations<budget){
     let best=null;
     for(let i=0;i<current.length;i++)for(let j=i+1;j<current.length;j++){
      const left=current[i],right=current[j],measure=row=>objective==='timeMinutes'?row.timeMinutes:cents(row[objective]),old=measure(left)+measure(right);
      const orientations=route=>route.supplierIds.length===1?[route.supplierIds]:[route.supplierIds,[...route.supplierIds].reverse()];
      for(const a of orientations(left))for(const b of orientations(right))for(const order of [[...a,...b],[...b,...a]]){
       const merged=checkedTour(order);if(!merged)continue;const saving=old-measure(merged);
       if(saving>0&&(!best||saving>best.saving||saving===best.saving&&identity(merged)<identity(best.merged)))best={i,j,merged,saving};
      }
     }
     if(!best)break;
     current=[...current.filter((_,index)=>index!==best.i&&index!==best.j),best.merged];
     feasible.push({date,supplierIds:ids,tours:current,...totals(current),heuristic:true});
    }
   }
   parts=frontier(feasible);
  }else{
   // Held–Karp paths with componentwise dominance keep exact fuel/time/toll
   // comparisons before final per-tour rounding. Paths with the same visited
   // set and last stop have identical future options; a dominated prefix can
   // never improve a later completion. This avoids replaying every permutation.
   const toursByMask=new Map(),paths=new Map(),preparedInter=new Map();
   const toll=(entry,field)=>!entry.splitConsistent?null:known(entry.route[field])?entry.route[field]:entry.site.tollsCost===0?0:null;
   for(let from=0;from<ids.length;from++)for(let to=0;to<ids.length;to++)if(from!==to){
    const route=inter.get(JSON.stringify([ids[from],ids[to]]));
    if(route&&known(route.distanceKm)&&known(route.durationMinutes)&&known(route.tollsCost)&&route.fromFingerprint===siteFingerprints.get(ids[from])&&route.toFingerprint===siteFingerprints.get(ids[to]))preparedInter.set(`${from}:${to}`,route);
    else warning('missing_inter_supplier_leg','Liaison routière dirigée absente, incomplète ou rattachée à d’anciennes adresses : cette tournée est écartée.',{fromSupplierId:ids[from],toSupplierId:ids[to]});
   }
   const pathDominates=(a,b)=>a.distanceKm<=b.distanceKm&&(!(logistics.valueTimeEnabled||wantTime)||a.durationMinutes<=b.durationMinutes)&&a.tollsCost<=b.tollsCost;
   function keepPath(key,candidate){
    const old=paths.get(key)??[];if(old.some(row=>pathDominates(row,candidate)))return;
    const next=[...old.filter(row=>!pathDominates(candidate,row)),candidate];
    if(next.length>bounded){searchComplete=false;warning('tour_path_frontier_bounded',`La frontière des chemins est limitée à ${bounded} variantes ; l’exhaustivité n’est plus annoncée.`);next.sort((a,b)=>(a.distanceKm*logistics.fuelConsumptionLPer100Km/100*logistics.fuelPricePerL+a.tollsCost+(logistics.valueTimeEnabled?a.durationMinutes/60*logistics.valuePerHour:0))-(b.distanceKm*logistics.fuelConsumptionLPer100Km/100*logistics.fuelPricePerL+b.tollsCost+(logistics.valueTimeEnabled?b.durationMinutes/60*logistics.valuePerHour:0)));}
    paths.set(key,next.slice(0,bounded));
   }
   for(let index=0;index<ids.length;index++){
    const entry=direct.get(ids[index]),outboundTolls=toll(entry,'outboundTollsCost');
    toursByMask.set(1<<index,[singletons[index]]);
    if(outboundTolls!=null)keepPath(`${1<<index}:${index}`,{order:[ids[index]],distanceKm:entry.route.outboundKm,durationMinutes:entry.route.outboundMinutes,tollsCost:outboundTolls});
    else warning('missing_direct_leg_tolls','Péage aller inconnu : ce fournisseur ne peut pas commencer une tournée commune.',{supplierIds:[ids[index]]});
   }
   for(let mask=1;mask<(1<<ids.length);mask++)for(let last=0;last<ids.length;last++){
    for(const path of paths.get(`${mask}:${last}`)??[]){
     if(path.order.length>1){const completed=tour(path.order,date);if(completed)toursByMask.set(mask,frontier([...(toursByMask.get(mask)??[]),completed]));}
     for(let next=0;next<ids.length;next++)if(!(mask&(1<<next))){const leg=preparedInter.get(`${last}:${next}`);if(leg)keepPath(`${mask|(1<<next)}:${next}`,{order:[...path.order,ids[next]],distanceKm:sum([path.distanceKm,leg.distanceKm]),durationMinutes:sum([path.durationMinutes,leg.durationMinutes]),tollsCost:sum([path.tollsCost,leg.tollsCost])});}
    }
   }
   const cache=new Map([[0,[{tours:[],...totals([])}]]]);function partition(mask){if(cache.has(mask))return cache.get(mask);const first=mask&-mask;let candidates=[];for(let subset=mask;subset;subset=(subset-1)&mask){if(!(subset&first)||!toursByMask.has(subset))continue;for(const selected of toursByMask.get(subset))for(const tail of partition(mask^subset)){const tours=[selected,...tail.tours];candidates.push({tours,...totals(tours)});}if(candidates.length>bounded*8)candidates=frontier(candidates);}const answer=frontier(candidates);cache.set(mask,answer);return answer;}
   parts=partition((1<<ids.length)-1).map(row=>({date,supplierIds:ids,...row}));
  }
  global=frontier(global.flatMap(previous=>parts.map(part=>({parts:[...previous.parts,part],...totals([...previous.parts,part])}))));
 }
 return {alternatives:global,searchComplete,issues,warnings,scope:{maxStopsExact,maxAlternatives:bounded,maxHeuristicEvaluations,directedPreparedRoadLegs:true,oneCustomerRoundTripPerTour:true,separateReceptionDates:true,timeCostIsCash:false,largeDomainMethod:'directed_greedy_merges_decision_and_cash'}};
}
