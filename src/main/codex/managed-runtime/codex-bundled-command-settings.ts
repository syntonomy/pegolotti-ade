export class CodexBundledCommandSettingsViolation extends Error {
  constructor() {
    super(
      'Ce réglage Codex lance une commande locale indisponible dans cette édition Mac App Store. Utilisez un service par URL ou un hôte distant.'
    )
    this.name = 'CodexBundledCommandSettingsViolation'
  }
}

export function assertCodexProviderSelection(provider: unknown): void {
  if (
    typeof provider === 'string' &&
    ['gcp', 'amazon-bedrock', 'amazon-bedrock-runtime'].includes(provider)
  ) {
    throw new CodexBundledCommandSettingsViolation()
  }
}

export function assertCodexCommandSettings(path: readonly string[], value: unknown): void {
  if (path.at(-1) === 'model_provider') {
    assertCodexProviderSelection(value)
  }
  const provider = path.indexOf('model_providers')
  if (provider !== -1 && value != null) {
    const tail = path.slice(provider + 2)
    if (
      tail[0] === 'auth' ||
      (tail[0] === 'name' && (value === 'Amazon Bedrock' || value === 'Amazon Bedrock Runtime')) ||
      (tail[0] === 'aws' && ['auth_refresh', 'credential_export'].includes(tail[1])) ||
      (tail[0] === 'gateway_oauth' && tail[1] === 'credential_export')
    ) {
      throw new CodexBundledCommandSettingsViolation()
    }
  }
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, nested] of Object.entries(value)) {
      assertCodexCommandSettings([...path, key], nested)
    }
  }
}
