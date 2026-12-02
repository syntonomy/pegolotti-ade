/** Editable laboratory inputs. These records are snapshots, not an ERP ledger. */
import {defaultOpportunityDecisionV28,normalizeOpportunityDecisionV28} from './opportunity-decision-settings-v28.mjs';
export const OPPORTUNITY_SETTINGS_VERSION_V25 = 25;

export function sourceFingerprintV25(text) {
  const value = String(text ?? '').normalize('NFC');
  let hash = 2166136261;
  for (const character of value) {
    const point = character.codePointAt(0);
    hash = Math.imul(hash ^ point, 16777619) >>> 0;
  }
  // A change detector for editable data; not an authentication or security hash.
  return `v25-fnv1a32-${hash.toString(16).padStart(8, '0')}`;
}

export function locationFingerprintV25(location = {}) {
  return sourceFingerprintV25(JSON.stringify({ address:location.address ?? '', latitude:location.latitude ?? null, longitude:location.longitude ?? null }));
}

export function defaultOpportunitySettingsV25() {
  return {
    version:25,
    decision:defaultOpportunityDecisionV28(),
    limits:{ maxExtraPercent:null, productOverrides:[] },
    stock:{ enabled:false, zones:[], offerFootprints:[], productStorage:[] },
    treasury:{ enabled:false, availableAmount:null, reserveAmount:0, taxBasis:'TTC' },
    logistics:{
      enabled:false, pickupEnabled:false, allowMixedFulfillment:false, sharedToursEnabled:false,
      customer:{ address:'', latitude:null, longitude:null },
      maxOneWayRoadKm:null, distanceComparison:'lt',
      fuelConsumptionLPer100Km:null, fuelPricePerL:null,
      valueTimeEnabled:false, valuePerHour:null,
      supplierSites:[], preparedRoutes:[], interSupplierRoutes:[], offerFulfillment:[], deliveryTariffs:[]
    }
  };
}

/** No numeric coercion: null means unknown, and a supplied zero stays zero. */
export function normalizeOpportunitySettingsV25(input = {}) {
  const errors = [], warnings = [];
  const object = (value, path) => {
    if (value == null) return {};
    if (typeof value !== 'object' || Array.isArray(value)) { errors.push(`${path} : objet attendu.`); return {}; }
    return value;
  };
  const string = (value, fallback = '') => typeof value === 'string' ? value : fallback;
  const number = (value, path, { nullable=true, fallback=null, min=0, max=Infinity } = {}) => {
    if (value === undefined) return fallback;
    if (value === null && nullable) return null;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
      errors.push(`${path} : nombre fini ${min === -Infinity ? '' : `≥ ${min} `}${Number.isFinite(max) ? `et ≤ ${max} ` : ''}attendu${nullable ? ' (ou null)' : ''}.`);
      return fallback;
    }
    return value;
  };
  const boolean = (value, path, fallback=false) => {
    if (value === undefined) return fallback;
    if (typeof value !== 'boolean') { errors.push(`${path} : booléen attendu.`); return fallback; }
    return value;
  };
  const rows = (value, path, mapper, key) => {
    if (value === undefined) return [];
    if (!Array.isArray(value)) { errors.push(`${path} : liste attendue.`); return []; }
    const seen = new Set();
    return value.map((raw,index) => {
      const row = mapper(object(raw, `${path}[${index}]`), `${path}[${index}]`);
      if (key) {
        const identity = row[key];
        if (!identity) errors.push(`${path}[${index}].${key} : identifiant requis.`);
        else if (seen.has(identity)) errors.push(`${path} : identifiant ${identity} en double.`);
        seen.add(identity);
      }
      return row;
    });
  };
  const location = (raw, path) => {
    const row = object(raw, path);
    return { address:string(row.address), latitude:number(row.latitude, `${path}.latitude`, {min:-90,max:90}), longitude:number(row.longitude, `${path}.longitude`, {min:-180,max:180}) };
  };
  const unit = (value, path, fallback='m3') => {
    if (value === undefined) return fallback;
    if (!['m3','pallet','kg'].includes(value)) { errors.push(`${path} : unité m3, pallet ou kg attendue.`); return fallback; }
    return value;
  };
  const storageRegime = (value, path) => {
    if (value == null || value === '') return null;
    if (!['ambient','chilled','frozen'].includes(value)) { errors.push(`${path} : ambient, chilled ou frozen attendu (ou null).`); return null; }
    return value;
  };
  const textList = (value, path) => {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.some(item => typeof item !== 'string' || !item)) { errors.push(`${path} : liste de textes non vides attendue.`); return []; }
    if (new Set(value).size !== value.length) errors.push(`${path} : doublon dans la liste.`);
    return value.slice();
  };
  const dimensions = (value,path) => {
    if (value == null) return null;
    const row=object(value,path);
    return {length:number(row.length,`${path}.length`),width:number(row.width,`${path}.width`),height:number(row.height,`${path}.height`)};
  };
  const source = object(input, 'settings');
  const decision=normalizeOpportunityDecisionV28(source.decision);errors.push(...decision.errors);
  const limits = object(source.limits, 'limits'), stock = object(source.stock, 'stock');
  const treasury = object(source.treasury, 'treasury'), logistics = object(source.logistics, 'logistics');
  const settings = {
    version:25,
    decision:decision.settings,
    limits:{
      maxExtraPercent:number(limits.maxExtraPercent, 'limits.maxExtraPercent'),
      productOverrides:rows(limits.productOverrides, 'limits.productOverrides', (row,path) => ({productId:string(row.productId),maxExtraPercent:number(row.maxExtraPercent,`${path}.maxExtraPercent`)}), 'productId')
    },
    stock:{
      enabled:boolean(stock.enabled,'stock.enabled'),
      zones:rows(stock.zones,'stock.zones',(row,path) => ({id:string(row.id),name:string(row.name),capacity:number(row.capacity,`${path}.capacity`),occupied:number(row.occupied,`${path}.occupied`),unit:unit(row.unit,`${path}.unit`),storageRegime:storageRegime(row.storageRegime,`${path}.storageRegime`)}),'id'),
      offerFootprints:rows(stock.offerFootprints,'stock.offerFootprints',(row,path) => ({offerId:string(row.offerId),zoneId:string(row.zoneId),perPack:number(row.perPack,`${path}.perPack`),dimensionsCm:dimensions(row.dimensionsCm,`${path}.dimensionsCm`),storageRegime:storageRegime(row.storageRegime,`${path}.storageRegime`),productId:row.productId == null ? null : string(row.productId),sourceText:string(row.sourceText)})),
      productStorage:rows(stock.productStorage,'stock.productStorage',(row,path)=>({productId:string(row.productId),allowedZoneIds:textList(row.allowedZoneIds,`${path}.allowedZoneIds`),allowedRegimes:textList(row.allowedRegimes,`${path}.allowedRegimes`).map((value,index)=>storageRegime(value,`${path}.allowedRegimes[${index}]`))}),'productId')
    },
    treasury:{
      enabled:boolean(treasury.enabled,'treasury.enabled'),
      availableAmount:number(treasury.availableAmount,'treasury.availableAmount',{min:-Infinity}),
      reserveAmount:number(treasury.reserveAmount,'treasury.reserveAmount',{nullable:false,fallback:0}),
      taxBasis:treasury.taxBasis === undefined ? 'TTC' : treasury.taxBasis
    },
    logistics:{
      enabled:boolean(logistics.enabled,'logistics.enabled'),
      pickupEnabled:boolean(logistics.pickupEnabled,'logistics.pickupEnabled'),
      allowMixedFulfillment:boolean(logistics.allowMixedFulfillment,'logistics.allowMixedFulfillment'),
      sharedToursEnabled:boolean(logistics.sharedToursEnabled,'logistics.sharedToursEnabled'),
      customer:location(logistics.customer,'logistics.customer'),
      maxOneWayRoadKm:number(logistics.maxOneWayRoadKm,'logistics.maxOneWayRoadKm'),
      distanceComparison:logistics.distanceComparison === undefined ? 'lt' : logistics.distanceComparison,
      fuelConsumptionLPer100Km:number(logistics.fuelConsumptionLPer100Km,'logistics.fuelConsumptionLPer100Km'),
      fuelPricePerL:number(logistics.fuelPricePerL,'logistics.fuelPricePerL'),
      valueTimeEnabled:boolean(logistics.valueTimeEnabled,'logistics.valueTimeEnabled'),
      valuePerHour:number(logistics.valuePerHour,'logistics.valuePerHour'),
      supplierSites:rows(logistics.supplierSites,'logistics.supplierSites',(row,path) => ({
        supplierId:string(row.supplierId),...location(row,path),
        deliveryConditionsText:string(row.deliveryConditionsText),
        deliveryFeeRuleIds:Array.isArray(row.deliveryFeeRuleIds) ? row.deliveryFeeRuleIds.filter(value => typeof value === 'string' && value.length > 0) : [],
        deliveryFeeMappingConfirmed:boolean(row.deliveryFeeMappingConfirmed,`${path}.deliveryFeeMappingConfirmed`),
        pickupAllowed:boolean(row.pickupAllowed,`${path}.pickupAllowed`,false),
        waitMinutes:number(row.waitMinutes,`${path}.waitMinutes`,{fallback:0}),
        loadingMinutes:number(row.loadingMinutes,`${path}.loadingMinutes`,{fallback:0}),
        parkingCost:number(row.parkingCost,`${path}.parkingCost`,{fallback:0}),
        tollsCost:number(row.tollsCost,`${path}.tollsCost`,{fallback:0}),
        pickupPriceAdjustment:number(row.pickupPriceAdjustment,`${path}.pickupPriceAdjustment`,{min:-Infinity,fallback:0})
      }),'supplierId'),
      preparedRoutes:rows(logistics.preparedRoutes,'logistics.preparedRoutes',(row,path) => ({
        supplierId:string(row.supplierId),
        outboundKm:number(row.outboundKm,`${path}.outboundKm`),returnKm:number(row.returnKm,`${path}.returnKm`),
        outboundMinutes:number(row.outboundMinutes,`${path}.outboundMinutes`),returnMinutes:number(row.returnMinutes,`${path}.returnMinutes`),
        outboundTollsCost:number(row.outboundTollsCost,`${path}.outboundTollsCost`),returnTollsCost:number(row.returnTollsCost,`${path}.returnTollsCost`),
        source:string(row.source,'manual'),calculatedAt:row.calculatedAt == null ? null : string(row.calculatedAt),
        customerFingerprint:row.customerFingerprint == null ? null : string(row.customerFingerprint),siteFingerprint:row.siteFingerprint == null ? null : string(row.siteFingerprint)
      }),'supplierId'),
      interSupplierRoutes:rows(logistics.interSupplierRoutes,'logistics.interSupplierRoutes',(row,path)=>({
        fromSupplierId:string(row.fromSupplierId),toSupplierId:string(row.toSupplierId),
        distanceKm:number(row.distanceKm,`${path}.distanceKm`),durationMinutes:number(row.durationMinutes,`${path}.durationMinutes`),tollsCost:number(row.tollsCost,`${path}.tollsCost`),
        source:string(row.source,'manual'),calculatedAt:row.calculatedAt==null?null:string(row.calculatedAt),
        fromFingerprint:row.fromFingerprint==null?null:string(row.fromFingerprint),toFingerprint:row.toFingerprint==null?null:string(row.toFingerprint)
      })),
      offerFulfillment:rows(logistics.offerFulfillment,'logistics.offerFulfillment',(row,path)=>({offerId:string(row.offerId),deliveryAllowed:boolean(row.deliveryAllowed,`${path}.deliveryAllowed`,true),pickupAllowed:boolean(row.pickupAllowed,`${path}.pickupAllowed`,true)}),'offerId'),
      deliveryTariffs:rows(logistics.deliveryTariffs,'logistics.deliveryTariffs',(row,path) => ({
        supplierId:string(row.supplierId),zoneLabel:string(row.zoneLabel),
        sourceText:string(row.sourceText),sourceFingerprint:row.sourceFingerprint == null ? null : string(row.sourceFingerprint),
        customerFingerprint:row.customerFingerprint == null ? null : string(row.customerFingerprint),siteFingerprint:row.siteFingerprint == null ? null : string(row.siteFingerprint),
        additive:boolean(row.additive,`${path}.additive`),
        baseFee:number(row.baseFee,`${path}.baseFee`),freeAbove:number(row.freeAbove,`${path}.freeAbove`),
        minOneWayRoadKm:number(row.minOneWayRoadKm,`${path}.minOneWayRoadKm`),maxOneWayRoadKm:number(row.maxOneWayRoadKm,`${path}.maxOneWayRoadKm`),
        minInclusive:boolean(row.minInclusive,`${path}.minInclusive`,true),maxInclusive:boolean(row.maxInclusive,`${path}.maxInclusive`,true),
        perKm:number(row.perKm,`${path}.perKm`,{fallback:0}),perKg:number(row.perKg,`${path}.perKg`,{fallback:0}),perPallet:number(row.perPallet,`${path}.perPallet`,{fallback:0}),
        taxRate:number(row.taxRate,`${path}.taxRate`,{max:1}),
        preparedAt:row.preparedAt == null ? null : string(row.preparedAt)
      }))
    }
  };
  if (settings.treasury.taxBasis !== 'TTC') errors.push('treasury.taxBasis : TTC requis pour les dépenses de trésorerie.');
  if (!['lt','lte'].includes(settings.logistics.distanceComparison)) errors.push('logistics.distanceComparison : lt ou lte attendu.');
  for (const [index,site] of (Array.isArray(logistics.supplierSites) ? logistics.supplierSites : []).entries()) {
    if (site?.deliveryFeeRuleIds !== undefined && (!Array.isArray(site.deliveryFeeRuleIds) || site.deliveryFeeRuleIds.some(value => typeof value !== 'string' || !value))) errors.push(`logistics.supplierSites[${index}].deliveryFeeRuleIds : liste d’identifiants texte non vides attendue.`);
  }
  for (const zone of settings.stock.zones) if (zone.capacity != null && zone.occupied != null && zone.occupied > zone.capacity) warnings.push(`Zone ${zone.id} : occupation déjà supérieure à la capacité.`);
  const zoneIds = new Set(settings.stock.zones.map(row => row.id));
  const footprints = new Set();
  for (const policy of settings.stock.productStorage) for (const zoneId of policy.allowedZoneIds) if (!zoneIds.has(zoneId)) errors.push(`Stock du produit ${policy.productId} : zone ${zoneId} inconnue.`);
  for (const footprint of settings.stock.offerFootprints) if (footprint.zoneId && !zoneIds.has(footprint.zoneId)) errors.push(`Empreinte ${footprint.offerId} : zone ${footprint.zoneId} inconnue.`);
  for (const footprint of settings.stock.offerFootprints) {
    const key=JSON.stringify([footprint.offerId,footprint.zoneId]);
    if (footprints.has(key)) errors.push(`Empreinte ${footprint.offerId}/${footprint.zoneId} en double.`);
    footprints.add(key);
  }
  for (const tariff of settings.logistics.deliveryTariffs) if (tariff.minOneWayRoadKm != null && tariff.maxOneWayRoadKm != null && tariff.minOneWayRoadKm > tariff.maxOneWayRoadKm) errors.push(`Barème ${tariff.supplierId} : intervalle de distance inversé.`);
  const routePairs=new Set();
  for(const route of settings.logistics.interSupplierRoutes){
    if(!route.fromSupplierId||!route.toSupplierId||route.fromSupplierId===route.toSupplierId)errors.push('Trajet inter-fournisseurs : deux fournisseurs distincts requis.');
    const key=JSON.stringify([route.fromSupplierId,route.toSupplierId]);
    if(routePairs.has(key))errors.push(`Trajet inter-fournisseurs ${route.fromSupplierId} → ${route.toSupplierId} en double.`);
    routePairs.add(key);
  }
  return {settings, valid:errors.length === 0, errors, warnings};
}

export const validateOpportunitySettingsV25 = normalizeOpportunitySettingsV25;

/** Explicit preparation action, never called by normalization or dispatch. */
export function bindPreparedRoutesV25(settings, now = new Date().toISOString()) {
  const copy = structuredClone(settings);
  const sites = new Map(copy.logistics.supplierSites.map(site => [site.supplierId,site]));
  const customerFingerprint = locationFingerprintV25(copy.logistics.customer);
  copy.logistics.preparedRoutes = copy.logistics.preparedRoutes.map(route => ({...route,calculatedAt:route.calculatedAt ?? now,customerFingerprint,siteFingerprint:sites.has(route.supplierId) ? locationFingerprintV25(sites.get(route.supplierId)) : null}));
  return copy;
}
