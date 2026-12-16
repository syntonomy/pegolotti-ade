import type { Bot } from '../../shared/bot-types'

const preparingAssistants = new Map<string, Promise<Bot>>()

export function prepareAssistantOnce(
  profileId: string,
  role: NonNullable<Bot['pegolottiManagedRole']> | 'products' | `supplier-agent:${string}`,
  prepare: () => Promise<Bot>
): Promise<Bot> {
  const key = `${profileId}:${role}`
  const pending = preparingAssistants.get(key)
  if (pending) {
    return pending
  }
  const preparing = prepare().finally(() => preparingAssistants.delete(key))
  preparingAssistants.set(key, preparing)
  return preparing
}
