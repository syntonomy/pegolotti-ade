import { useCallback, useEffect, useRef, useState } from 'react'
import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import type { PegolottiOpenAtLoginStatus } from '../../../../shared/pegolotti-background-collection'

/** Reads the OS login item, the only source of truth; re-reads on focus after a Login Items visit. */
export function usePegolottiOpenAtLogin() {
  const api = window.api?.pegolotti
  const mounted = useRef(true)
  const [status, setStatus] = useState<PegolottiOpenAtLoginStatus | null>(null)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)

  const refresh = useCallback(async () => {
    if (!api) {
      return
    }
    try {
      const next = await api.openAtLogin()
      if (mounted.current) {
        setStatus(next)
      }
    } catch {
      if (mounted.current) {
        setStatus('unsupported')
      }
    }
  }, [api])

  useEffect(() => {
    mounted.current = true
    void refresh()
    const onFocus = () => void refresh()
    window.addEventListener('focus', onFocus)
    return () => {
      mounted.current = false
      window.removeEventListener('focus', onFocus)
    }
  }, [refresh])

  async function setEnabled(enabled: boolean): Promise<void> {
    if (!api || saving) {
      return
    }
    setSaving(true)
    setFailed(false)
    await finishPegolottiAction(
      async () => {
        try {
          const next = await api.setOpenAtLogin(enabled)
          if (mounted.current) {
            setStatus(next)
          }
        } catch {
          if (mounted.current) {
            setFailed(true)
          }
        }
      },
      () => {
        if (mounted.current) {
          setSaving(false)
        }
      }
    )
  }

  return {
    status,
    saving,
    failed,
    setEnabled,
    openLoginItems: () => void api?.openLoginItemsSettings().catch(() => undefined)
  }
}
