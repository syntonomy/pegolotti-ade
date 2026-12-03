const names: Readonly<Record<string, string>> = {
  calculer_preparation_commande: 'Calculer la répartition de la préparation',
  modifier_article_preparation: 'Modifier un article de la préparation',
  examiner_paniers_preparation: 'Vérifier les paniers fournisseur',
  lancer_releve_fournisseur: 'Lancer le relevé du fournisseur',
  lancer_releve_promotions_fournisseur: 'Lancer le relevé des promotions',
  preparer_connexion_fournisseur: 'Ouvrir la connexion au fournisseur',
  proposer_modification_panier: 'Préparer une modification du panier'
}
const fields: Readonly<Record<string, string>> = {
  action: 'Action',
  quantity: 'Quantité',
  maximumQuantity: 'Quantité maximale',
  acceptAlternatives: 'Alternatives acceptées',
  fournisseur: 'Fournisseur'
}
const technicalKey = /(?:^id$|Id$|_id$|[Rr]evision|[Dd]igest|[Hh]ash|[Tt]oken|[Pp]ath|empreinte)/u
const technicalValue = /^(?:[0-9a-f]{32,}|[0-9a-f]{8}-[0-9a-f-]{27}|connector-[0-9a-f]{16})$/iu
const titlePattern = /^Allow the pegolotti_ade MCP server to run tool "([a-z][a-z_0-9]+)"\?$/u

function labelForField(key: string): string {
  return fields[key] ?? key.replace(/([a-z])([A-Z])/gu, '$1 $2').replaceAll('_', ' ')
}

function describeValue(value: unknown, label = '', depth = 0): string[] {
  if (depth > 5 || value == null) {
    return []
  }
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => describeValue(item, `${label} ${index + 1}`, depth + 1))
  }
  if (typeof value === 'object') {
    return Object.entries(value).flatMap(([key, entry]) =>
      technicalKey.test(key)
        ? []
        : describeValue(entry, [label, labelForField(key)].filter(Boolean).join(' / '), depth + 1)
    )
  }
  if (typeof value === 'string' && technicalValue.test(value)) {
    return []
  }
  const shown = typeof value === 'boolean' ? (value ? 'Oui' : 'Non') : String(value)
  return label ? [`${label} · ${shown}`] : []
}

function businessDetail(detail: string | null | undefined): string | null {
  try {
    return detail ? describeValue(JSON.parse(detail)).join('\n') || null : null
  } catch {
    return null
  }
}

export function pegolottiApprovalLabel(title: string, detail?: string | null) {
  const match = titlePattern.exec(title)
  if (!match) {
    return null
  }
  const tool = match[1]
  return {
    title:
      names[tool] ??
      tool.replaceAll('_', ' ').replace(/^./u, (first) => first.toLocaleUpperCase('fr')),
    detail: businessDetail(detail)
  }
}
