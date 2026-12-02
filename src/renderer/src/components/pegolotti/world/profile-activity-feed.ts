import { useAppStore } from '@/store'

type ProfileActivity<T> = Readonly<{ profileId: string; activity: T | null }>
type Listener<T> = (activity: T | null) => void
type Source<T> = {
  read: () => Promise<ProfileActivity<T>>
  subscribe: (callback: (update: ProfileActivity<T>) => void) => () => void
}
type ProfileFeed<T> = {
  listeners: Set<Listener<T>>
  latest?: ProfileActivity<T>
  unsubscribe: () => void
}

export function shareProfileActivityFeed<T>(source: () => Source<T> | undefined) {
  const feeds = new Map<string, ProfileFeed<T>>()

  return (profileId: string, listener: Listener<T>): (() => void) => {
    const isCurrentProfile = () => useAppStore.getState().activeOrcaProfileId === profileId
    let feed = feeds.get(profileId)
    if (feed) {
      feed.listeners.add(listener)
      if (feed.latest && isCurrentProfile()) {
        listener(feed.latest.activity)
      }
    } else {
      const api = source()
      if (!api) {
        return () => {}
      }
      const created: ProfileFeed<T> = {
        listeners: new Set([listener]),
        unsubscribe: () => {}
      }
      feed = created
      feeds.set(profileId, created)
      let receivedUpdate = false
      const publish = (update: ProfileActivity<T>): void => {
        if (
          feeds.get(profileId) === created &&
          update.profileId === profileId &&
          isCurrentProfile()
        ) {
          receivedUpdate = true
          created.latest = update
          created.listeners.forEach((callback) => callback(update.activity))
        }
      }
      created.unsubscribe = api.subscribe(publish)
      void api.read().then(
        (update) => {
          if (!receivedUpdate) {
            publish(update)
          }
        },
        () => {}
      )
    }
    const subscribed = feed
    return () => {
      subscribed.listeners.delete(listener)
      if (subscribed.listeners.size === 0 && feeds.get(profileId) === subscribed) {
        feeds.delete(profileId)
        subscribed.unsubscribe()
      }
    }
  }
}
