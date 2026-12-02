export function menuRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

export function menuText(value: unknown, limit = 240): string | null {
  return typeof value === 'string' ? value.trim().slice(0, limit) || null : null
}
