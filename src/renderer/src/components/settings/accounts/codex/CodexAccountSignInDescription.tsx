import type { Translate } from '@/i18n/use-translate'

export function CodexAccountSignInDescription({
  remote,
  runtimeLabel,
  t
}: {
  remote: boolean
  runtimeLabel: string
  t: Translate
}) {
  return (
    <>
      <span className="block">
        {t(
          'auto.components.settings.AccountsPane.cedfab35ab',
          'You can use your current Codex login or add accounts to switch between them.'
        )}
      </span>
      <span className="block">
        {remote
          ? t(
              'auto.components.settings.AccountsPane.remoteScopeAuthContext',
              'Each account keeps its own sign-in context on {{value0}}.',
              { value0: runtimeLabel }
            )
          : t(
              'auto.components.settings.AccountsPane.340d6f7a85',
              'Each account has a separate sign-in stored on this device.'
            )}
      </span>
    </>
  )
}
