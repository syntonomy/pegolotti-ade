import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'
import type {
  ClaudeRateLimitAccountsState,
  CodexRateLimitAccountsState,
  CodexSystemDefaultIdentity
} from '../../../../../../shared/agent-accounts/managed-account-types'
import { resolveLocalAccountRuntimeTarget } from '../../../../../../shared/agent-accounts/local-account-runtime'
import { getRendererAppPlatform } from '../../../../app-shell/platform/renderer-app-platform'
import { getIntlLocale, translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import {
  type LocalAccountRuntime,
  getHostRuntimeLabel
} from '../../../../lib/provider-accounts/account-runtime-label'

export const EMPTY_WSL_DISTROS: string[] = []

export function getCodexAccountLabels(t: Translate = translate) {
  const pegolotti = typeof window !== 'undefined' && Boolean(window.api?.pegolotti)
  return {
    title: pegolotti
      ? t('pegolotti.assistantSetup.chatgptAccount', 'ChatGPT account')
      : t('auto.components.settings.AccountsPane.ef91cfa06b', 'Codex'),
    accounts: pegolotti
      ? t('pegolotti.assistantSetup.selectedAccount', 'Account in use')
      : t('auto.components.settings.AccountsPane.bd16d363ed', 'Codex accounts'),
    purpose: pegolotti
      ? t(
          'pegolotti.assistantSetup.accountPurpose',
          'Choose the account used for new assistant sessions.'
        )
      : t(
          'auto.components.settings.AccountsPane.d0d53b7eb0',
          'Choose which Codex account is used to check current usage limits.'
        ),
    defaultAccount: pegolotti
      ? t('pegolotti.assistantSetup.defaultAccount', 'Default sign-in')
      : t('auto.components.settings.AccountsPane.f2a265f8c7', 'System default'),
    selected: pegolotti
      ? t('pegolotti.assistantSetup.selectedAccount', 'Account in use')
      : t('auto.components.settings.AccountsPane.e74831fb6b', 'Active')
  }
}

// System default has no saved identity; show live host login or custom-provider detail, falling back when signed out.
export function getCodexSystemDefaultSubtitle(
  identity: CodexSystemDefaultIdentity | undefined,
  runtimeSentenceLabel: string,
  t: Translate = translate
): string {
  if (identity?.authKind === 'oauth' && identity.email) {
    return identity.email
  }
  if (identity?.authKind === 'api-key') {
    return t(
      'auto.components.settings.AccountsPane.codexSystemDefaultCustomProvider',
      'Custom provider — no usage tracked.'
    )
  }
  if (typeof window !== 'undefined' && window.api?.pegolotti) {
    return t('pegolotti.assistantSetup.defaultAccountContext', 'Default sign-in on {{value0}}.', {
      value0: runtimeSentenceLabel
    })
  }
  return t(
    'auto.components.settings.AccountsPane.fcc4093fc1',
    'Use your current {{value0}} Codex login.',
    { value0: runtimeSentenceLabel }
  )
}

export function getCodexAccountRuntimeLabel(
  account: CodexRateLimitAccountsState['accounts'][number],
  hostLabel = getHostRuntimeLabel()
): string {
  if (account.managedHomeRuntime === 'wsl') {
    return account.wslDistro ? `WSL ${account.wslDistro}` : 'WSL'
  }
  return hostLabel
}

export function getClaudeAccountRuntimeLabel(
  account: ClaudeRateLimitAccountsState['accounts'][number],
  hostLabel = getHostRuntimeLabel()
): string {
  if (account.managedAuthRuntime === 'wsl') {
    return account.wslDistro ? `WSL ${account.wslDistro}` : 'WSL'
  }
  return hostLabel
}

export function getSelectedAccountRuntime(
  settings: GlobalSettings,
  wslSupportedPlatform: boolean,
  wslAvailable: boolean,
  wslDistros: string[],
  wslCapabilitiesLoading: boolean,
  /** A WSL host's distro: its accounts are this desktop's for that distro, with no location to pick. */
  wslHostDistro: string | null = null,
  t: Translate = translate
): LocalAccountRuntime {
  // Display the concrete target behind persisted auto policy.
  const resolvedRuntime = wslHostDistro
    ? { runtime: 'wsl' as const, wslDistro: wslHostDistro }
    : resolveLocalAccountRuntimeTarget(settings, getRendererAppPlatform())
  if ((wslSupportedPlatform || wslHostDistro) && resolvedRuntime.runtime === 'wsl') {
    if (!wslHostDistro && !wslAvailable && !wslCapabilitiesLoading) {
      return {
        runtime: 'wsl',
        label: t('auto.components.settings.AccountsPane.8619f9afa9', 'WSL')
      }
    }
    const configuredDistro = resolvedRuntime.wslDistro?.trim() || null
    const selectedDistro =
      wslHostDistro ??
      (configuredDistro && (wslCapabilitiesLoading || wslDistros.includes(configuredDistro))
        ? configuredDistro
        : null)
    return {
      runtime: 'wsl',
      wslDistro: selectedDistro,
      label: selectedDistro
        ? translate('pegolotti.accounts.97fc661dcf56', 'WSL {{value0}}', { value0: selectedDistro })
        : t('auto.components.settings.AccountsPane.2358ac71d2', 'WSL default')
    }
  }
  return { runtime: 'host', label: getHostRuntimeLabel(t) }
}

export function formatAccountTimestamp(
  timestamp: number,
  intlLocale: string = getIntlLocale()
): string {
  return new Date(timestamp).toLocaleString(intlLocale, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  })
}

/** One secondary line from whichever account details are known. */
export function joinAccountDetails(parts: readonly (string | null | undefined)[]): string {
  return parts.filter(Boolean).join(' · ')
}
