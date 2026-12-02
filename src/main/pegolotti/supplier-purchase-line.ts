import { foldCatalogueText } from './supplier-catalogue'

const documentCharges =
  /^(?:(?:frais|forfait|forfaitaire|cout|supplement|prestation) (?:de |d |du |des )?(?:transport|livraison|expedition|port|logistique|carburant|manutention|dossier|service)\b|(?:participation (?:aux )?)?frais (?:de |d |du |des )\b|(?:consigne|deconsigne|remise|rabais|ristourne|escompte|ecotaxe|eco participation)\b|(?:sous total|report|total (?:ht|ttc)|tva)\b|(?:port|livraison|transport|expedition)(?: (?:offert|offerte|facture|facturee|gratuit|gratuite|ventes))?$)/

export function isSupplierMerchandiseLine(name: string): boolean {
  const label = foldCatalogueText(name)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
  return label.length > 0 && !documentCharges.test(label)
}
