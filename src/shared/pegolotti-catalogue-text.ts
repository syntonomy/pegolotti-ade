export function foldCatalogueText(value: unknown): string {
  return String(value).normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('fr')
}
