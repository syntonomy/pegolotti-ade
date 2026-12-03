import { useEffect, useState } from 'react'
import { useAppStore } from '@/store'

export function usePegolottiDiscoveryUnread(enabled: boolean): number {
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  const [value, setValue] = useState<{ profileId: string; count: number }>()

  useEffect(() => {
    const api = window.api?.pegolotti?.supplierDiscovery
    if (!enabled || !profileId || !api) {
      return
    }
    let active = true
    let last = 0
    const load = () => {
      const sequence = (last += 1)
      void api.inbox(profileId).then(
        ({ unreadCount }) => {
          if (active && sequence === last) {
            setValue({ profileId, count: unreadCount })
          }
        },
        () => {}
      )
    }
    const stop = api.onChanged((changed) => {
      if (changed === profileId) {
        load()
      }
    })
    load()
    return () => {
      active = false
      stop()
    }
  }, [enabled, profileId])

  return enabled && value?.profileId === profileId ? value.count : 0
}
