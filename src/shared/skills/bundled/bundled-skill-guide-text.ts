export function normalizeGuideReference(value: string): string {
  return value
    .trim()
    .replace(/^references\//, '')
    .replace(/\.md$/, '')
}

export function composeFullSkillGuide(
  markdown: string,
  references: readonly { name: string; markdown: string }[]
): string {
  if (references.length === 0) {
    return markdown
  }
  const header =
    '\n\n---\n\n# Bundled references\n\n' +
    'These references belong to the version-matched guide above. Read only the documents ' +
    'named by its action gates.\n'
  const documents = references
    .map(
      (reference) =>
        `\n<!-- bundled-reference: references/${reference.name}.md -->\n\n${reference.markdown.trimEnd()}\n`
    )
    .join('')
  return `${markdown.trimEnd()}${header}${documents}`
}

const HOST_CAPABILITY_BLOCK =
  /<!-- host-capability: ([a-z-]+) -->\n+([\s\S]*?)\n+<!-- \/host-capability -->(\n*)/g

export function hasHostCapabilityBlocks(markdown: string): boolean {
  return markdown.includes('<!-- host-capability: ')
}

export function filterHostCapabilityBlocks(markdown: string, enabled: ReadonlySet<string>): string {
  return markdown.replace(HOST_CAPABILITY_BLOCK, (_block, name: string, body: string, tail) =>
    enabled.has(name) ? `${body}${tail}` : ''
  )
}
