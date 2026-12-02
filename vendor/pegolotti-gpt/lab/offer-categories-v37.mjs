/** Human classification belongs to the current supplier document. Preparation
 * may refresh machine facts but cannot undo an explicit, still-current edit. */
import {registrySourceFingerprintV9} from './workflow-formulas-v9.mjs';
const RAW_KEYS=['supplierId','name','sku','description','packText','sourceText','conditionsText','sourceDate','version','productKey'];
const MARKER=/^manual-offer-v37:fnv1a64:[0-9a-f]{16}$/u;
const own=(value,key)=>Object.hasOwn(value,key);
export function manualOfferSourceKeyV37(offer){
 if(!offer||typeof offer.id!=='string'||!offer.id)throw new TypeError('Offre source requise pour ses catégories.');
 return 'manual-offer-v37:'+registrySourceFingerprintV9(Object.fromEntries(RAW_KEYS.map(key=>[key,offer[key]??null])));
}
export function isCurrentManualOfferFactV37(offer,fact){return !!offer&&fact?.offerId===offer.id&&typeof fact.manualSourceKeyV37==='string'&&MARKER.test(fact.manualSourceKeyV37)&&fact.manualSourceKeyV37===manualOfferSourceKeyV37(offer);}
export function normalizeOfferFactProvenanceV37(offer,fact){
 const result={offerId:fact.offerId,tags:[...fact.tags],tagsKnown:fact.tagsKnown};
 if(!own(fact,'manualSourceKeyV37'))return result;
 if(typeof fact.manualSourceKeyV37!=='string'||!MARKER.test(fact.manualSourceKeyV37))throw new TypeError('Provenance des catégories manuelles invalide.');
 if(isCurrentManualOfferFactV37(offer,fact))result.manualSourceKeyV37=fact.manualSourceKeyV37;
 else result.tagsKnown=false;
 return result;
}
export function makeManualOfferFactV37(offer,existing={},patch={}){
 const tags=own(patch,'tags')?patch.tags:existing.tags||[],tagsKnown=own(patch,'tagsKnown')?patch.tagsKnown:existing.tagsKnown===true;
 if(!Array.isArray(tags)||tags.length>100||tags.some(tag=>typeof tag!=='string'||!tag.trim()||tag.length>150)||typeof tagsKnown!=='boolean')throw new TypeError('Catégories et état de connaissance invalides.');
 return {offerId:offer.id,tags:[...new Set(tags)].sort(),tagsKnown,manualSourceKeyV37:manualOfferSourceKeyV37(offer)};
}
export function mergePreparedOfferFactV37(offer,existing,prepared){
 return isCurrentManualOfferFactV37(offer,existing)?normalizeOfferFactProvenanceV37(offer,existing):{offerId:prepared.offerId,tags:[...prepared.tags],tagsKnown:prepared.tagsKnown};
}
