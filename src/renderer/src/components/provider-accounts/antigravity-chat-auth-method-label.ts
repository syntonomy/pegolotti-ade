import type { Translate } from '@/i18n/use-translate'

export function antigravityChatAuthMethodLabel(method: string, t: Translate): string | null {
  if (method === 'oauth-business') {
    return t('accounts.antigravity.enterprise', 'Gemini Enterprise')
  }
  return method === 'oauth-personal' ? t('accounts.antigravity.personal', 'Google account') : null
}
