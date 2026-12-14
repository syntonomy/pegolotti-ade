// Chats a product continues after a usage limit whatever the person's setting says.

let owner: ((sessionId: string) => boolean) | null = null

/** Registered by the product that owns delegated agent work; null removes it. */
export function setUsageLimitProductContinue(next: ((sessionId: string) => boolean) | null): void {
  owner = next
}

export function usageLimitProductContinues(sessionId: string): boolean {
  try {
    return owner?.(sessionId) === true
  } catch {
    return false
  }
}
