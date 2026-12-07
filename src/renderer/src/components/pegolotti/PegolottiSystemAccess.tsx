import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type {
  DeveloperPermissionId,
  DeveloperPermissionState
} from '../../../../shared/app-lifecycle/permissions/developer-permissions-types'
import { developerPermissionStatusLabel } from '../settings/developer-permissions/developer-permission-status'

const permissions = [
  [
    'accessibility',
    'auto.components.settings.DeveloperPermissionsPane.5b2f22ca2d',
    'Accessibility'
  ],
  ['screen', 'auto.components.settings.DeveloperPermissionsPane.515baa0f5c', 'Screen recording'],
  [
    'full-disk-access',
    'auto.components.settings.DeveloperPermissionsPane.c566bca278',
    'Full Disk Access'
  ],
  [
    'local-network',
    'auto.components.settings.DeveloperPermissionsPane.78b1e0b9d4',
    'Local network'
  ],
  ['microphone', 'auto.components.settings.DeveloperPermissionsPane.16381e040a', 'Microphone'],
  ['camera', 'auto.components.settings.DeveloperPermissionsPane.e5b5f3d6b9', 'Camera'],
  ['automation', 'auto.components.settings.DeveloperPermissionsPane.e119f0d66b', 'Automation']
] as const

export function PegolottiSystemAccess() {
  const t = useTranslate()
  const [states, setStates] = useState<DeveloperPermissionState[]>([])
  const [pending, setPending] = useState<DeveloperPermissionId | null>(null)
  const [failed, setFailed] = useState(false)
  const current = useRef(true)
  const sequence = useRef(0)
  const refresh = useCallback(async () => {
    const revision = ++sequence.current
    try {
      const next = await window.api.developerPermissions.getStatus()
      if (current.current && sequence.current === revision) {
        setStates(next)
        setFailed(false)
      }
    } catch {
      if (current.current && sequence.current === revision) {
        setFailed(true)
      }
    }
  }, [])
  useEffect(() => {
    current.current = true
    void refresh()
    window.addEventListener('focus', refresh)
    return () => {
      current.current = false
      window.removeEventListener('focus', refresh)
    }
  }, [refresh])
  async function request(id: DeveloperPermissionId) {
    setPending(id)
    try {
      const status = states.find((state) => state.id === id)?.status
      await (status === 'denied' || status === 'restricted'
        ? window.api.developerPermissions.openSettings({ id })
        : window.api.developerPermissions.request({ id }))
      await refresh()
    } catch {
      if (current.current) {
        setFailed(true)
      }
    } finally {
      if (current.current) {
        setPending(null)
      }
    }
  }
  const supported = permissions.filter(([id]) =>
    states.some((s) => s.id === id && s.status !== 'unsupported')
  )
  if (!supported.length && !failed) {
    return null
  }
  return (
    <section className="space-y-3 rounded-lg border border-border p-4">
      <h3 className="text-sm font-semibold">
        {t('pegolotti.setup.systemTitle', 'Computer access')}
      </h3>
      <p className="text-sm text-muted-foreground">
        {t(
          'pegolotti.setup.systemDescription',
          'Enable the system access used to control this computer and read your files. The operating system records each decision; some changes require reopening Pegolotti.'
        )}
      </p>
      {supported.map(([id, key, label]) => {
        const status = states.find((s) => s.id === id)?.status
        return (
          <div key={id} className="flex items-center justify-between gap-3">
            <div className="text-sm">
              <p>{t(key, label)}</p>
              <p className="text-xs text-muted-foreground">
                {developerPermissionStatusLabel(id, status, t)}
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={pending !== null || status === 'granted' || status === 'ready'}
              onClick={() => void request(id)}
            >
              {t('pegolotti.setup.configure', 'Configure')}
            </Button>
          </div>
        )
      })}
      {failed && (
        <p role="alert" className="text-sm">
          {t('pegolotti.setup.systemFailed', 'System access could not be checked. Try again.')}
        </p>
      )}
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={pending !== null}
        onClick={() => void refresh()}
      >
        {t('pegolotti.setup.checkAccess', 'Check access')}
      </Button>
    </section>
  )
}
