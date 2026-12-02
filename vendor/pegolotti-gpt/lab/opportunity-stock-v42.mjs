/** Physical reception checks use the chosen supplier reference, never a store
 * product's average volume. Measurements are editable preparation data. */
import {decimalAddV25,decimalMultiplyV25} from './opportunity-logistics-v25.mjs';

const finite=value=>typeof value==='number'&&Number.isFinite(value);
const positive=value=>finite(value)&&value>0;
export function footprintVolumeM3V42(dimensionsCm){
  if(!dimensionsCm||!['length','width','height'].every(key=>positive(dimensionsCm[key])))return null;
  return decimalMultiplyV25(decimalMultiplyV25(decimalMultiplyV25(dimensionsCm.length,dimensionsCm.width),dimensionsCm.height),.000001);
}

export function createOfferStockEvaluatorV42(stock){
  if(!stock?.enabled)return ()=>({usage:[],assignments:[],checks:[],issues:[]});
  const zones=new Map((stock.zones||[]).map(row=>[row.id,row]));
  const policies=new Map((stock.productStorage||[]).map(row=>[row.productId,row]));
  const mappingRequired=policies.size>0||(stock.zones||[]).some(row=>row.storageRegime)||(stock.offerFootprints||[]).some(row=>row.storageRegime||row.dimensionsCm);
  const footprintsByOffer=new Map(),cache=new Map();
  for(const row of stock.offerFootprints||[]){const rows=footprintsByOffer.get(row.offerId)||[];rows.push(row);footprintsByOffer.set(row.offerId,rows);}
  function inspect(line){
    const cacheKey=JSON.stringify([line.offerId,line.productId,line.packs]);if(cache.has(cacheKey))return cache.get(cacheKey);
    const usage=[],assignments=[],checks=[],issues=[],add=(kind,code,message,extra={})=>issues.push({kind,code,message,...extra});let volumeKnown=true;
    const footprints=footprintsByOffer.get(line.offerId)||[],policy=policies.get(line.productId);
    if(!footprints.length){volumeKnown=false;add('unknown','missing_stock_footprint',`Référence ${line.offerId} : encombrement et emplacement à renseigner.`,{offerId:line.offerId,productId:line.productId});}
    if(mappingRequired&&(!policy||!policy.allowedZoneIds?.length||!policy.allowedRegimes?.length))add('unknown','missing_stock_product_mapping',`Produit ${line.productId||'?'} : zones autorisées ou régimes de conservation non renseignés.`,{offerId:line.offerId,productId:line.productId});
    for(const footprint of footprints){
      const zone=zones.get(footprint.zoneId);
      if(!zone){volumeKnown=false;add('unknown','unknown_stock_zone',`Référence ${line.offerId} : emplacement ${footprint.zoneId||'?'} inconnu.`,{offerId:line.offerId,zoneId:footprint.zoneId});continue;}
      const extra={offerId:line.offerId,productId:line.productId,zoneId:zone.id,storageRegime:footprint.storageRegime??null,zoneStorageRegime:zone.storageRegime??null};
      if(footprint.productId&&footprint.productId!==line.productId)add('blocked','stock_product_mapping_mismatch',`Référence ${line.offerId} : l'encombrement est associé à un autre produit magasin.`,extra);
      if(policy?.allowedZoneIds?.length&&!policy.allowedZoneIds.includes(zone.id))add('blocked','stock_zone_not_allowed',`Produit ${line.productId} : emplacement ${zone.name||zone.id} non autorisé.`,extra);
      // A declared conservation requirement cannot be treated as absent merely
      // because one side of the offer/location mapping is not prepared.
      if(footprint.storageRegime||zone.storageRegime||policy?.allowedRegimes?.length){
        if(!footprint.storageRegime||!zone.storageRegime)add('unknown','missing_stock_storage_regime',`Référence ${line.offerId} : conservation de l'offre ou de l'emplacement inconnue.`,extra);
        else if(footprint.storageRegime!==zone.storageRegime)add('blocked','stock_storage_regime_mismatch',`Référence ${line.offerId} : conservation ${footprint.storageRegime} incompatible avec ${zone.name||zone.id} (${zone.storageRegime}).`,extra);
        if(footprint.storageRegime&&policy?.allowedRegimes?.length&&!policy.allowedRegimes.includes(footprint.storageRegime))add('blocked','stock_product_storage_regime_forbidden',`Produit ${line.productId} : conservation ${footprint.storageRegime} non autorisée.`,extra);
      }
      const measuredVolume=zone.unit==='m3'?footprintVolumeM3V42(footprint.dimensionsCm):null;
      const perPack=finite(footprint.perPack)&&footprint.perPack>=0?footprint.perPack:measuredVolume;
      let quantity=null;
      if(!finite(perPack)||!finite(line.packs)||line.packs<0){volumeKnown=false;add('unknown','missing_stock_offer_volume',`Référence ${line.offerId} : encombrement par unité achetée inconnu.`,extra);}
      else{
        quantity=decimalMultiplyV25(line.packs,perPack);
        usage.push({zoneId:zone.id,unit:zone.unit,quantity});
      }
      const assignment={...extra,packs:line.packs,unit:zone.unit,perPack:perPack??null,quantity,dimensionsCm:footprint.dimensionsCm??null,volumeSource:finite(footprint.perPack)?'declared_per_pack':measuredVolume!==null?'dimensions_cm':null,sourceText:footprint.sourceText||''};
      assignments.push(assignment);
      const ownIssues=issues;
      checks.push({kind:'stock_assignment',...assignment,status:ownIssues.some(row=>row.kind==='blocked')?'blocked':ownIssues.length?'incomplete':'passed'});
    }
    const result={usage:volumeKnown?usage:null,assignments,checks,issues};if(cache.size<20000)cache.set(cacheKey,result);return result;
  }
  return (lines=[],{details=true}={})=>{
    const usage=new Map(),assignments=[],checks=[],issues=[];let volumeKnown=true;
    for(const line of lines){const physical=inspect(line);issues.push(...physical.issues);if(details){assignments.push(...physical.assignments);checks.push(...physical.checks);}if(physical.usage===null)volumeKnown=false;else for(const item of physical.usage){const row=usage.get(item.zoneId)||{zoneId:item.zoneId,unit:item.unit,quantity:0};row.quantity=decimalAddV25(row.quantity,item.quantity);usage.set(row.zoneId,row);}}
    return {usage:volumeKnown?[...usage.values()]:null,assignments,checks,issues};
  };
}

export function evaluateOfferStockV42({stock,lines=[]}={}){return createOfferStockEvaluatorV42(stock)(lines);}
