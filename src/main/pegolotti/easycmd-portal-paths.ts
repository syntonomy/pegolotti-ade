export const easyCmdLoginPath = '/Account/Login'

export const easyCmdCataloguePaths = {
  entry: '/Home/SelectClient',
  preparation: '/Home/PasserCommande',
  script: '/Scripts/passerCommande_articles_1.js',
  families: '/Home/getListeFamilles',
  subfamilies: '/Home/getListeSousFamilles',
  articles: '/Home/getListeArticles'
} as const

export function easyCmdExactPath(value: string, origin: string, path: string): boolean {
  const url = URL.parse(value, origin)
  return url?.href === new URL(path, origin).href
}
