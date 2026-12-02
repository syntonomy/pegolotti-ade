import product from '../../../resources/pegolotti/product.json'

const inheritedFeatures: Record<string, readonly [english: string, french: string]> = {
  'orca mobile': ['mobile companion', 'compagnon mobile'],
  'orca relay': ['remote relay', 'relais distant'],
  'orca cloud': ['cloud service', 'service cloud'],
  'orca cli': ['desktop CLI', 'CLI du bureau'],
  'orca desktop': [product.displayName, product.displayName],
  'orca account': ['cloud account', 'compte du service cloud'],
  'compte orca cloud': ['cloud account', 'compte du service cloud'],
  'compte orca': ['cloud account', 'compte du service cloud'],
  'orca browser': ['desktop browser', 'navigateur du bureau'],
  'orca server': ['remote server', 'serveur distant'],
  'orca servers': ['remote servers', 'serveurs distants'],
  'remote orca server': ['remote server', 'serveur distant'],
  'remote orca servers': ['remote servers', 'serveurs distants'],
  'serveur orca': ['remote server', 'serveur distant'],
  'serveurs orca': ['remote servers', 'serveurs distants'],
  'serveur orca distant': ['remote server', 'serveur distant'],
  'serveurs orca distants': ['remote servers', 'serveurs distants'],
  'navigateur orca': ['desktop browser', 'navigateur du bureau'],
  'orca community plugins': ['Community catalog', 'Catalogue communautaire'],
  'orca official plugins': ['Official compatibility catalog', 'Catalogue officiel de compatibilité']
}

// Change UI copy before interpolation, leaving links, commands and user-supplied values intact.
const protectedText = /`[^`\n]*`|<[^>]+>|[a-z][a-z0-9+.-]*:\/\/[^\s<>]+|{{[^{}]+}}|@Orca\b/
const featureNames = Object.keys(inheritedFeatures).sort((a, b) => b.length - a.length)
const brandedCopy = new RegExp(
  String.raw`${protectedText.source}|(?<![\w./@\\])(?:d['\u2019]|à )?(?:${featureNames.join('|')}|orca)(?![\w/\\]|\.[\w])`,
  'gi'
)

export function desktopProductCopy(value: string, language: string): string {
  if (!/orca/i.test(value)) {
    return value
  }
  const french = language === 'fr'
  return value.replace(brandedCopy, (match, offset: number) => {
    if (/^[`<{@]|:\/\//.test(match) || match === 'orca') {
      return match
    }
    const hasPreposition = /^(?:d['’]|à )/i.test(match)
    const label = hasPreposition ? match.slice(2) : match
    const feature = inheritedFeatures[label.toLowerCase()]
    const replacement = feature?.[french ? 1 : 0] ?? product.displayName
    if (hasPreposition) {
      const prefix = french
        ? match.toLowerCase().startsWith('à ')
          ? feature
            ? 'au '
            : 'à '
          : feature
            ? 'du '
            : 'de '
        : match.slice(0, 2)
      return (
        (match[0] === match[0].toUpperCase() ? prefix[0].toUpperCase() + prefix.slice(1) : prefix) +
        replacement
      )
    }
    return offset === 0 ? replacement[0].toUpperCase() + replacement.slice(1) : replacement
  })
}

export function desktopProductCatalog(
  catalog: Record<string, unknown>,
  language: string
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(catalog).map(([key, value]) => [
      key,
      typeof value === 'string'
        ? desktopProductCopy(value, language)
        : value && typeof value === 'object' && !Array.isArray(value)
          ? desktopProductCatalog(value as Record<string, unknown>, language)
          : value
    ])
  )
}
