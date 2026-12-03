/** Stock-only extraction of normalizeOpportunitySettingsV25. No activation preference is persisted. */
export function normalizeStockResourcesV25(input = {}) {
  const errors = [],
    warnings = []
  const object = (value, path) => {
    if (value == null) {
      return {}
    }
    if (typeof value !== 'object' || Array.isArray(value)) {
      errors.push(`${path} : objet attendu.`)
      return {}
    }
    return value
  }
  const string = (value, fallback = '') => (typeof value === 'string' ? value : fallback)
  const number = (
    value,
    path,
    { nullable = true, fallback = null, min = 0, max = Infinity } = {}
  ) => {
    if (value === undefined) {
      return fallback
    }
    if (value === null && nullable) {
      return null
    }
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
      errors.push(
        `${path} : nombre fini ${min === -Infinity ? '' : `≥ ${min} `}${Number.isFinite(max) ? `et ≤ ${max} ` : ''}attendu${nullable ? ' (ou null)' : ''}.`
      )
      return fallback
    }
    return value
  }
  const boolean = (value, path, fallback = false) => {
    if (value === undefined) {
      return fallback
    }
    if (typeof value !== 'boolean') {
      errors.push(`${path} : booléen attendu.`)
      return fallback
    }
    return value
  }
  const rows = (value, path, mapper, key) => {
    if (value === undefined) {
      return []
    }
    if (!Array.isArray(value)) {
      errors.push(`${path} : liste attendue.`)
      return []
    }
    const seen = new Set()
    return value.map((raw, index) => {
      const row = mapper(object(raw, `${path}[${index}]`), `${path}[${index}]`)
      if (key) {
        const identity = row[key]
        if (!identity) {
          errors.push(`${path}[${index}].${key} : identifiant requis.`)
        } else if (seen.has(identity)) {
          errors.push(`${path} : identifiant ${identity} en double.`)
        }
        seen.add(identity)
      }
      return row
    })
  }
  const unit = (value, path, fallback = 'm3') => {
    if (value === undefined) {
      return fallback
    }
    if (!['m3', 'pallet', 'kg'].includes(value)) {
      errors.push(`${path} : unité m3, pallet ou kg attendue.`)
      return fallback
    }
    return value
  }
  const storageRegime = (value, path) => {
    if (value == null || value === '') {
      return null
    }
    if (!['ambient', 'chilled', 'frozen'].includes(value)) {
      errors.push(`${path} : ambient, chilled ou frozen attendu (ou null).`)
      return null
    }
    return value
  }
  const textList = (value, path) => {
    if (value === undefined) {
      return []
    }
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string' || !item)) {
      errors.push(`${path} : liste de textes non vides attendue.`)
      return []
    }
    if (new Set(value).size !== value.length) {
      errors.push(`${path} : doublon dans la liste.`)
    }
    return value.slice()
  }
  const dimensions = (value, path) => {
    if (value == null) {
      return null
    }
    const row = object(value, path)
    return {
      length: number(row.length, `${path}.length`),
      width: number(row.width, `${path}.width`),
      height: number(row.height, `${path}.height`)
    }
  }
  const stockInput = object(input, 'stock')
  const stock = {
    enabled: boolean(stockInput.enabled, 'stock.enabled'),
    zones: rows(
      stockInput.zones,
      'stock.zones',
      (row, path) => ({
        id: string(row.id),
        name: string(row.name),
        capacity: number(row.capacity, `${path}.capacity`),
        occupied: number(row.occupied, `${path}.occupied`),
        unit: unit(row.unit, `${path}.unit`),
        storageRegime: storageRegime(row.storageRegime, `${path}.storageRegime`)
      }),
      'id'
    ),
    offerFootprints: rows(stockInput.offerFootprints, 'stock.offerFootprints', (row, path) => ({
      offerId: string(row.offerId),
      zoneId: string(row.zoneId),
      perPack: number(row.perPack, `${path}.perPack`),
      dimensionsCm: dimensions(row.dimensionsCm, `${path}.dimensionsCm`),
      storageRegime: storageRegime(row.storageRegime, `${path}.storageRegime`),
      productId: row.productId == null ? null : string(row.productId),
      sourceText: string(row.sourceText)
    })),
    productStorage: rows(
      stockInput.productStorage,
      'stock.productStorage',
      (row, path) => ({
        productId: string(row.productId),
        allowedZoneIds: textList(row.allowedZoneIds, `${path}.allowedZoneIds`),
        allowedRegimes: textList(row.allowedRegimes, `${path}.allowedRegimes`).map((value, index) =>
          storageRegime(value, `${path}.allowedRegimes[${index}]`)
        )
      }),
      'productId'
    )
  }
  for (const zone of stock.zones) {
    if (zone.capacity != null && zone.occupied != null && zone.occupied > zone.capacity) {
      warnings.push(`Zone ${zone.id} : occupation déjà supérieure à la capacité.`)
    }
  }
  const zoneIds = new Set(stock.zones.map((row) => row.id))
  const footprints = new Set()
  for (const policy of stock.productStorage) {
    for (const zoneId of policy.allowedZoneIds) {
      if (!zoneIds.has(zoneId)) {
        errors.push(`Stock du produit ${policy.productId} : zone ${zoneId} inconnue.`)
      }
    }
  }
  for (const footprint of stock.offerFootprints) {
    if (footprint.zoneId && !zoneIds.has(footprint.zoneId)) {
      errors.push(`Empreinte ${footprint.offerId} : zone ${footprint.zoneId} inconnue.`)
    }
  }
  for (const footprint of stock.offerFootprints) {
    const key = JSON.stringify([footprint.offerId, footprint.zoneId])
    if (footprints.has(key)) {
      errors.push(`Empreinte ${footprint.offerId}/${footprint.zoneId} en double.`)
    }
    footprints.add(key)
  }
  return { stock, valid: errors.length === 0, errors, warnings }
}
