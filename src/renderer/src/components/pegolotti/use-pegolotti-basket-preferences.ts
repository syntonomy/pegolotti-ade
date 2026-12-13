import { useEffect, useState } from 'react'
import type {
  PegolottiBasketPreferenceChange,
  PegolottiBasketPreferencesView
} from '../../../../shared/pegolotti-basket-preferences'

export function usePegolottiBasketPreferences(profileId: string | null) {
  const api = window.api?.pegolotti
  // Keyed by profile so a switch never shows or saves over another profile's choices.
  const [loaded, setLoaded] = useState<{
    profileId: string
    view: PegolottiBasketPreferencesView
  } | null>(null)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    if (!profileId || !api?.basketPreferences) {
      return
    }
    void api
      .basketPreferences()
      .then((next) => {
        if (active) {
          setLoaded({ profileId, view: next })
        }
      })
      .catch(() => {
        if (active) {
          setFailed(true)
        }
      })
    return () => {
      active = false
    }
  }, [api, profileId])
  function save(change: PegolottiBasketPreferenceChange): void {
    if (!profileId || !api?.saveBasketPreferences) {
      return
    }
    setSaving(true)
    setFailed(false)
    void api
      .saveBasketPreferences({ profileId, ...change })
      .then((next) => setLoaded({ profileId, view: next }))
      .catch(() => setFailed(true))
      .then(() => setSaving(false))
  }
  const view = loaded && loaded.profileId === profileId ? loaded.view : null
  return { view, saving, failed, save }
}
