import { locationFingerprintV25, sourceFingerprintV25 } from './opportunity-settings-v25.mjs';

const finite = value => typeof value === 'number' && Number.isFinite(value);
const nonnegative = value => finite(value) && value >= 0;
const money = value => Math.round((value + Number.EPSILON) * 100) / 100;
// Resource values are finite decimal input data, not approximate measurements
// with an implicit epsilon. Keep decimal arithmetic exact until display.
function decimalParts(value) {
  if (!finite(value)) throw new TypeError('Nombre décimal fini requis.');
  const [coefficient,exponentText='0']=String(value).toLowerCase().split('e');
  const negative=coefficient.startsWith('-'),unsigned=coefficient.replace(/^[-+]/,'');
  const [whole,fraction='']=unsigned.split('.');
  let numerator=BigInt((whole+fraction)||'0')*(negative?-1n:1n),scale=fraction.length-Number(exponentText);
  if(scale<0){numerator*=10n**BigInt(-scale);scale=0;}
  return {numerator,scale};
}
function decimalAlign(a,b){const scale=Math.max(a.scale,b.scale);return {a:a.numerator*10n**BigInt(scale-a.scale),b:b.numerator*10n**BigInt(scale-b.scale),scale};}
function decimalAddParts(a,b){const aligned=decimalAlign(a,b);return {numerator:aligned.a+aligned.b,scale:aligned.scale};}
function decimalMultiplyParts(a,b){return {numerator:a.numerator*b.numerator,scale:a.scale+b.scale};}
function decimalCompareParts(a,b){const aligned=decimalAlign(a,b);return aligned.a<aligned.b?-1:aligned.a>aligned.b?1:0;}
function decimalNumber(value){
  const negative=value.numerator<0n,digits=(negative?-value.numerator:value.numerator).toString().padStart(value.scale+1,'0');
  const text=value.scale?digits.slice(0,-value.scale)+'.'+digits.slice(-value.scale):digits;
  const answer=Number((negative?'-':'')+text);
  if(!finite(answer))throw new RangeError('Somme ou produit décimal hors de la plage numérique.');
  return answer;
}
export function decimalAddV25(a,b){return decimalNumber(decimalAddParts(decimalParts(a),decimalParts(b)));}
export function decimalMultiplyV25(a,b){return decimalNumber(decimalMultiplyParts(decimalParts(a),decimalParts(b)));}
const finish = result => {
  result.status = result.issues.some(issue => issue.kind === 'blocked') ? 'infeasible' : result.issues.length ? 'incomplete' : 'feasible';
  result.feasible = result.status === 'incomplete' ? null : result.status === 'feasible';
  return result;
};

/** Per supplier / reception: transport is charged once, never once per product. */
export function evaluateSupplierLogisticsV25({
  settings, supplierId, mode='delivery', date=null, goodsEconomic=null,
  shippingEconomic=null, shippingCash=null, weightKg=null, pallets=null, taxRate=null
} = {}) {
  const logistics = settings?.logistics ?? {};
  const result = {
    supplierId,mode,date,status:'feasible',feasible:true,issues:[],warnings:[],
    shippingReplacementKnown:false,shippingReplacementEconomic:null,shippingReplacementCash:null,
    shippingReplacementReason:null,route:null,fuelCost:0,parkingCost:0,tollsCost:0,
    timeMinutes:0,timeValueCost:0,cashTransportCost:0,economicTransportCost:0,decisionTransportCost:0,
    costBasis:'Carburant, péages et stationnement saisis TTC ; récupération de TVA non présumée.'
  };
  const unknown = (code,message) => result.issues.push({kind:'unknown',code,message});
  const blocked = (code,message) => result.issues.push({kind:'blocked',code,message});
  if (!['delivery','pickup'].includes(mode)) { blocked('invalid_mode','Mode logistique inconnu.'); return finish(result); }
  if (!logistics.enabled) {
    if (mode === 'pickup') blocked('logistics_disabled','Le retrait ne peut pas être proposé lorsque la comparaison logistique est désactivée.');
    else result.warnings.push('Comparaison logistique désactivée : les frais natifs du fournisseur sont conservés.');
    return finish(result);
  }
  const site = (logistics.supplierSites ?? []).find(row => row.supplierId === supplierId);
  const route = (logistics.preparedRoutes ?? []).find(row => row.supplierId === supplierId);
  const checkRoute = () => {
    if (!site) { unknown('missing_supplier_site',`Adresse du point fournisseur ${supplierId} absente.`); return false; }
    if (!route) { unknown('missing_route',`Trajet routier préparé absent pour ${supplierId}.`); return false; }
    let usable = true;
    if (!site.address?.trim() || !logistics.customer?.address?.trim()) { unknown('missing_route_address','Adresse du client ou du dépôt de retrait absente.'); usable=false; }
    if (!route.customerFingerprint || !route.siteFingerprint) { unknown('unbound_route','Le trajet n’est pas rattaché aux adresses courantes ; préparer le trajet.'); usable=false; }
    else if (route.customerFingerprint !== locationFingerprintV25(logistics.customer) || route.siteFingerprint !== locationFingerprintV25(site)) { unknown('stale_route','Adresse ou coordonnées modifiées depuis la préparation du trajet.'); usable=false; }
    if (!nonnegative(route.outboundKm)) { unknown('missing_outbound_distance','Distance routière aller inconnue.'); usable=false; }
    result.route = {...route};
    return usable;
  };

  if (mode === 'delivery') {
    const tariffs = (logistics.deliveryTariffs ?? []).filter(row => row.supplierId === supplierId);
    if (!tariffs.length) return finish(result); // The commercial engine remains authoritative.
    let matching = tariffs;
    const distanceNeeded = tariffs.some(tariff => tariff.minOneWayRoadKm != null || tariff.maxOneWayRoadKm != null || tariff.perKm > 0);
    if (distanceNeeded) {
      if (!checkRoute()) return finish(result);
      matching = tariffs.filter(tariff => (tariff.minOneWayRoadKm == null || (tariff.minInclusive === false ? route.outboundKm > tariff.minOneWayRoadKm : route.outboundKm >= tariff.minOneWayRoadKm)) && (tariff.maxOneWayRoadKm == null || (tariff.maxInclusive === false ? route.outboundKm < tariff.maxOneWayRoadKm : route.outboundKm <= tariff.maxOneWayRoadKm)));
    }
    if (!matching.length) { unknown('delivery_zone_uncovered','Aucun barème préparé ne couvre cette distance ; aucun tarif gratuit n’est présumé.'); return finish(result); }
    if (matching.length > 1) { unknown('ambiguous_delivery_tariff','Plusieurs barèmes de livraison se recouvrent pour cette destination.'); return finish(result); }
    const tariff = matching[0];
    result.tariff = {...tariff};
    if (!site) unknown('missing_supplier_site','Point fournisseur absent pour vérifier la source du barème.');
    const currentSource = site ? site.deliveryConditionsText : tariff.sourceText;
    if (!currentSource?.trim()) unknown('missing_delivery_conditions','Texte source du barème de livraison absent.');
    if (!tariff.sourceFingerprint || tariff.sourceFingerprint !== sourceFingerprintV25(currentSource)) unknown('stale_delivery_tariff','Conditions de livraison modifiées ou barème non préparé.');
    if (!site?.address?.trim() || !logistics.customer?.address?.trim()) unknown('missing_delivery_address','Adresse du client ou du fournisseur absente.');
    if (!tariff.customerFingerprint || tariff.customerFingerprint !== locationFingerprintV25(logistics.customer) || !tariff.siteFingerprint || tariff.siteFingerprint !== locationFingerprintV25(site)) unknown('stale_delivery_destination','Barème non préparé pour les adresses courantes.');
    if (!nonnegative(tariff.baseFee)) unknown('missing_delivery_fee','Montant de base du barème inconnu.');
    if (tariff.freeAbove != null && !nonnegative(goodsEconomic)) unknown('missing_goods_subtotal','Sous-total produits nécessaire au calcul du franco.');
    const free = tariff.freeAbove != null && nonnegative(goodsEconomic) && goodsEconomic >= tariff.freeAbove;
    for (const coefficient of ['perKm','perKg','perPallet']) if (!free && !nonnegative(tariff[coefficient])) unknown(`missing_delivery_${coefficient}`,`Coefficient ${coefficient} du barème inconnu.`);
    if (!free && tariff.perKg > 0 && !nonnegative(weightKg)) unknown('missing_delivery_weight','Poids nécessaire au calcul de la livraison.');
    if (!free && tariff.perPallet > 0 && !nonnegative(pallets)) unknown('missing_delivery_pallets','Nombre de palettes nécessaire au calcul de la livraison.');
    if (result.issues.length) return finish(result);
    const fee = free ? 0 : money(tariff.baseFee + (tariff.perKm ?? 0) * (route?.outboundKm ?? 0) + (tariff.perKg ?? 0) * (weightKg ?? 0) + (tariff.perPallet ?? 0) * (pallets ?? 0));
    const rate = nonnegative(tariff.taxRate) ? tariff.taxRate : nonnegative(taxRate) ? taxRate : null;
    const cash = fee === 0 ? 0 : rate != null ? money(fee * (1 + rate)) : null;
    if (tariff.additive) {
      result.economicTransportCost=fee;
      result.cashTransportCost=cash;
      result.decisionTransportCost=fee;
      result.shippingReplacementReason='Supplément préparé ajouté aux frais natifs ; aucun autre frais supprimé.';
    } else {
      result.shippingReplacementKnown=true;
      result.shippingReplacementEconomic=fee;
      result.shippingReplacementCash=cash;
      result.shippingReplacementReason=free ? 'Franco du barème préparé atteint.' : 'Frais de livraison calculés sur le barème préparé pour cette destination.';
    }
    if (cash == null) {
      const message='TVA de livraison inconnue : décaissement TTC non confirmé.';
      if (settings?.treasury?.enabled) unknown('missing_delivery_tax',message); else result.warnings.push(message);
    }
    result.engineShippingQuote={economic:shippingEconomic,cash:shippingCash};
    return finish(result);
  }

  if (!logistics.pickupEnabled) blocked('pickup_disabled','L’utilisateur n’a pas accepté le retrait.');
  if (site?.pickupAllowed === false) blocked('supplier_pickup_forbidden','Ce fournisseur n’autorise pas le retrait.');
  const routeReady = checkRoute();
  if (routeReady && logistics.maxOneWayRoadKm != null) {
    if (!nonnegative(logistics.maxOneWayRoadKm)) unknown('invalid_distance_limit','Limite de retrait invalide.');
    else {
      const within = logistics.distanceComparison === 'lte' ? route.outboundKm <= logistics.maxOneWayRoadKm : route.outboundKm < logistics.maxOneWayRoadKm;
      if (!within) blocked('pickup_distance_exceeded',`Distance aller ${route.outboundKm} km hors limite ${logistics.distanceComparison === 'lte' ? '≤' : '<'} ${logistics.maxOneWayRoadKm} km.`);
    }
  }
  if (!nonnegative(route?.returnKm)) unknown('missing_return_distance','Distance routière retour inconnue ; aucun doublement automatique de l’aller.');
  if (!nonnegative(logistics.fuelConsumptionLPer100Km)) unknown('missing_fuel_consumption','Consommation du véhicule inconnue.');
  if (!nonnegative(logistics.fuelPricePerL)) unknown('missing_fuel_price','Prix du carburant inconnu.');
  for (const field of ['parkingCost','tollsCost','waitMinutes','loadingMinutes']) if (!nonnegative(site?.[field])) unknown(`missing_${field}`,`${field} : valeur inconnue.`);
  for (const field of ['outboundMinutes','returnMinutes']) if (!nonnegative(route?.[field])) unknown(`missing_${field}`,`${field} : durée inconnue.`);
  if (logistics.valueTimeEnabled && !nonnegative(logistics.valuePerHour)) unknown('missing_hourly_value','Valorisation horaire activée sans valeur connue.');
  result.shippingReplacementKnown=true;
  result.shippingReplacementEconomic=0;
  result.shippingReplacementCash=0;
  result.shippingReplacementReason='Retrait : remplacer uniquement les règles de frais de livraison identifiées, conserver les frais de préparation.';
  result.deliveryFeeRuleIds=site?.deliveryFeeRuleIds ?? [];
  const distancesKnown = routeReady && nonnegative(route.returnKm);
  const fuelKnown = distancesKnown && nonnegative(logistics.fuelConsumptionLPer100Km) && nonnegative(logistics.fuelPricePerL);
  result.fuelCost = fuelKnown ? money((route.outboundKm + route.returnKm) * logistics.fuelConsumptionLPer100Km / 100 * logistics.fuelPricePerL) : null;
  result.parkingCost=nonnegative(site?.parkingCost) ? site.parkingCost : null;
  result.tollsCost=nonnegative(site?.tollsCost) ? site.tollsCost : null;
  const timeParts=[route?.outboundMinutes,route?.returnMinutes,site?.waitMinutes,site?.loadingMinutes];
  result.timeMinutes=timeParts.every(nonnegative) ? timeParts.reduce((sum,value)=>sum+value,0) : null;
  result.timeValueCost=logistics.valueTimeEnabled ? (result.timeMinutes != null && nonnegative(logistics.valuePerHour) ? money(result.timeMinutes / 60 * logistics.valuePerHour) : null) : 0;
  const adjustment=site?.pickupPriceAdjustment;
  if (!finite(adjustment)) unknown('missing_pickup_adjustment','Ajustement explicite du retrait inconnu.');
  const directParts=[result.fuelCost,result.parkingCost,result.tollsCost,adjustment];
  result.cashTransportCost=directParts.every(finite) ? money(directParts.reduce((sum,value)=>sum+value,0)) : null;
  result.economicTransportCost=result.cashTransportCost;
  result.decisionTransportCost=result.economicTransportCost != null && result.timeValueCost != null ? money(result.economicTransportCost + result.timeValueCost) : null;
  return finish(result);
}

/** Optional feasibility checks. Disabled modules impose no data prerequisites. */
export function evaluateOpportunityControlsV25({settings,baselineQuantities=[],purchasedQuantities=[],stockUsage=null,totalCash=null} = {}) {
  const result={status:'feasible',feasible:true,issues:[],warnings:[],checks:[]};
  const add=(kind,code,message,details={})=>result.issues.push({kind,code,message,...details});
  const aggregate=(rows,label)=> {
    const map=new Map();
    for (const row of rows ?? []) {
      if (!row?.productId || !nonnegative(row.quantity) || typeof row.unit !== 'string' || !row.unit) { add('unknown','invalid_quantity',`${label} : quantité et unité normalisées requises.`); continue; }
      const prior=map.get(row.productId);
      if (prior && prior.unit !== row.unit) { add('unknown','quantity_unit_mismatch',`${label} ${row.productId} : unités incompatibles.`); continue; }
      map.set(row.productId,{quantity:decimalAddV25(prior?.quantity ?? 0,row.quantity),unit:row.unit});
    }
    return map;
  };
  const baseline=aggregate(baselineQuantities,'Besoin'),purchased=aggregate(purchasedQuantities,'Achat');
  const overrides=new Map((settings?.limits?.productOverrides ?? []).map(row=>[row.productId,row.maxExtraPercent]));
  const ids=new Set([...baseline.keys(),...purchased.keys()]);
  for (const productId of ids) {
    const need=baseline.get(productId),order=purchased.get(productId);
    const maxExtraPercent=overrides.has(productId) ? overrides.get(productId) : settings?.limits?.maxExtraPercent;
    if (need && order && need.unit !== order.unit) { add('unknown','quantity_unit_mismatch',`Produit ${productId} : besoin et achat dans des unités différentes.`); continue; }
    if (maxExtraPercent == null) continue;
    if (!nonnegative(maxExtraPercent)) { add('unknown','invalid_surplus_limit',`Produit ${productId} : limite de surachat invalide.`); continue; }
    const exactLimit=decimalMultiplyParts(decimalParts(need?.quantity ?? 0),decimalMultiplyParts(decimalAddParts(decimalParts(100),decimalParts(maxExtraPercent)),decimalParts(.01)));
    const limit=decimalNumber(exactLimit),quantity=order?.quantity ?? 0;
    const feasible=decimalCompareParts(decimalParts(quantity),exactLimit)<=0;
    result.checks.push({kind:'surplus',productId,unit:need?.unit ?? order?.unit,baselineQuantity:need?.quantity ?? 0,purchasedQuantity:quantity,maxExtraPercent,maxQuantity:limit,status:feasible?'passed':'blocked'});
    if (!feasible) add('blocked','surplus_exceeded',`Produit ${productId} : ${quantity} dépasse la limite ${limit}.`,{productId,quantity,limit});
  }
  if (settings?.stock?.enabled) {
    if (!Array.isArray(stockUsage)) add('unknown','missing_stock_usage','Occupation supplémentaire inconnue alors que le contrôle stock est activé.');
    else {
      const usage=new Map(),zones=new Map((settings.stock.zones ?? []).map(row=>[row.id,row]));
      for (const row of stockUsage) {
        const zone=zones.get(row?.zoneId);
        if (!zone) { add('unknown','unknown_stock_zone',`Zone ${row?.zoneId ?? '?'} absente.`); continue; }
        if (!nonnegative(row.quantity) || row.unit !== zone.unit) { add('unknown','invalid_stock_usage',`Zone ${zone.id} : occupation inconnue ou unité incompatible.`); continue; }
        usage.set(zone.id,decimalAddV25(usage.get(zone.id) ?? 0,row.quantity));
      }
      for (const [zoneId,quantity] of usage) {
        const zone=zones.get(zoneId);
        if (!nonnegative(zone.capacity) || !nonnegative(zone.occupied)) { add('unknown','missing_stock_capacity',`Capacité ou occupation de ${zoneId} inconnue.`); continue; }
        const projectedParts=decimalAddParts(decimalParts(zone.occupied),decimalParts(quantity)),projected=decimalNumber(projectedParts),feasible=decimalCompareParts(projectedParts,decimalParts(zone.capacity))<=0;
        result.checks.push({kind:'stock',zoneId,unit:zone.unit,capacity:zone.capacity,occupied:zone.occupied,additionalQuantity:quantity,projected,status:feasible?'passed':'blocked'});
        if (!feasible) add('blocked','stock_capacity_exceeded',`Zone ${zoneId} : occupation ${projected} supérieure à ${zone.capacity}.`,{zoneId,projected,capacity:zone.capacity});
      }
    }
  } else result.checks.push({kind:'stock',status:'disabled'});
  if (settings?.treasury?.enabled) {
    const {availableAmount,reserveAmount,taxBasis}=settings.treasury;
    if (!finite(availableAmount) || !nonnegative(reserveAmount) || !finite(totalCash) || totalCash<0 || taxBasis!=='TTC') add('unknown','missing_treasury_inputs','Contrôle trésorerie activé : disponible, réserve et décaissement TTC connus requis.');
    else {
      const rawRemainingParts=decimalAddParts(decimalParts(availableAmount),decimalParts(-totalCash)),rawRemaining=decimalNumber(rawRemainingParts),remaining=money(rawRemaining),feasible=decimalCompareParts(rawRemainingParts,decimalParts(reserveAmount))>=0;
      result.checks.push({kind:'treasury',taxBasis:'TTC',availableAmount,reserveAmount,totalCash,remaining,rawRemaining,status:feasible?'passed':'blocked'});
      if (!feasible) add('blocked','treasury_exceeded',`Solde exact ${rawRemaining} inférieur à la réserve ${reserveAmount}.`,{remaining,rawRemaining,reserveAmount});
    }
  } else result.checks.push({kind:'treasury',status:'disabled'});
  return finish(result);
}
