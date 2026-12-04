export function sameSupplierOrigin(value: string, origin: string): URL | null {
  const url = URL.parse(value, origin)
  return url?.protocol === 'https:' && url.origin === origin && !url.username && !url.password
    ? url
    : null
}
