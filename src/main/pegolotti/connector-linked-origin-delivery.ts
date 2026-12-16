function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null
}

/** Derives an omitted linkedOrigins from the other origins the manifest's reads and routes name. */
export function connectorManifestWithLinkedOrigins(blob: string): string {
  let parsed: Record<string, unknown> | null
  try {
    parsed = record(JSON.parse(blob))
  } catch {
    return blob
  }
  const manifest = parsed
  if (!manifest || manifest.version !== 1 || 'linkedOrigins' in manifest) {
    return blob
  }
  const used = new Set<string>()
  const addUsed = (origin: unknown) => {
    if (typeof origin === 'string' && origin !== manifest.origin) {
      used.add(origin)
    }
  }
  for (const program of Object.values(record(manifest.programs) ?? {})) {
    const reads = record(program)?.reads
    for (const read of Array.isArray(reads) ? reads : []) {
      addUsed(record(read)?.origin)
    }
  }
  Object.values(record(manifest.routeOrigins) ?? {}).forEach(addUsed)
  return used.size ? JSON.stringify({ ...manifest, linkedOrigins: [...used] }) : blob
}
