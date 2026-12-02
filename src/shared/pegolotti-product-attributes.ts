import type { PegolottiCatalogueProduct } from './pegolotti-catalogue'

type RawAttribute = NonNullable<PegolottiCatalogueProduct['attributes']>[number]
type AttributeInput = Pick<PegolottiCatalogueProduct, 'attributes' | 'brand'>

export const PEGOLOTTI_ATTRIBUTE_LABELS = {
  brand: 'Marque',
  origin: 'Origine déclarée',
  storage: 'Mode de conservation'
} as const

type AttributeKey = keyof typeof PEGOLOTTI_ATTRIBUTE_LABELS

export type PegolottiCatalogueAttributeEvidence = {
  key: AttributeKey
  status: 'observed' | 'conflict' | 'unknown'
  value: string | null
  sources: RawAttribute[]
}

const fields = [
  { key: 'brand', aliases: ['marque', 'marque commerciale', 'brand', 'brand name'] },
  {
    key: 'origin',
    aliases: ['origine', 'pays d origine', 'pays origine', 'country of origin', 'origin country']
  },
  {
    key: 'storage',
    aliases: ['conservation', 'mode de conservation', 'storage mode', 'storage condition']
  }
] as const satisfies readonly { key: AttributeKey; aliases: readonly string[] }[]

const originAliases = new Map([
  ['fr', 'France'],
  ['france', 'France'],
  ['ue', 'Union européenne'],
  ['eu', 'Union européenne'],
  ['union europeenne', 'Union européenne'],
  ['european union', 'Union européenne'],
  ['hors ue', 'Hors Union européenne'],
  ['non eu', 'Hors Union européenne'],
  ['hors union europeenne', 'Hors Union européenne']
])

const storageAliases = new Map([
  ['frais', 'Frais'],
  ['refrigere', 'Réfrigéré'],
  ['refrigerated', 'Réfrigéré'],
  ['chilled', 'Réfrigéré'],
  ['congele', 'Congelé'],
  ['frozen', 'Congelé'],
  ['surgele', 'Surgelé'],
  ['deep frozen', 'Surgelé'],
  ['temperature ambiante', 'Température ambiante'],
  ['ambient', 'Température ambiante'],
  ['room temperature', 'Température ambiante']
])

const missingLabels = new Set([
  '',
  'inconnu',
  'inconnue',
  'non communique',
  'non indique',
  'non renseigne',
  'non applicable',
  'a preciser',
  'not specified',
  'unknown',
  'n a'
])

function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('fr')
}

function attributeLabel(text: string): string {
  return fold(text)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function observedValue(key: AttributeKey, value: string): string | null | undefined {
  const label = attributeLabel(value)
  if (missingLabels.has(label)) {
    return undefined
  }
  if (key === 'storage') {
    return storageAliases.get(label) ?? null
  }
  const text = value.trim().replace(/\s+/g, ' ')
  return key === 'origin' ? (originAliases.get(label) ?? text) : text
}

export function readPegolottiCatalogueAttributes(
  product: AttributeInput
): PegolottiCatalogueAttributeEvidence[] {
  const attributes = product.attributes ?? []
  return fields.flatMap(({ key, aliases }) => {
    const names: readonly string[] = aliases
    const sources = attributes.filter(({ name }) => names.includes(attributeLabel(name)))
    if (key === 'brand' && product.brand?.trim()) {
      sources.unshift({ name: 'Marque de la fiche', value: product.brand })
    }
    if (!sources.length) {
      return []
    }
    const values = new Map<string, string>()
    let unrecognized = false
    for (const source of sources) {
      const value = observedValue(key, source.value)
      if (value === null) {
        unrecognized = true
      }
      if (value && !values.has(fold(value))) {
        values.set(fold(value), value)
      }
    }
    const status =
      values.size > 1 ? 'conflict' : values.size === 1 && !unrecognized ? 'observed' : 'unknown'
    return [
      {
        key,
        status,
        value: status === 'observed' ? (values.values().next().value ?? null) : null,
        sources
      }
    ]
  })
}
