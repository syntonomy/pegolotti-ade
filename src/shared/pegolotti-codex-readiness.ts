export type PegolottiCodexRuntime = {
  source: 'managed' | 'external' | null
  version: string | null
  minimumVersion: string
  state: 'ready' | 'missing' | 'incompatible' | 'unavailable'
}

export type PegolottiCodexReadiness = {
  profileId: string
  runtime: PegolottiCodexRuntime
  /** Local credential evidence. The provider remains responsible for accepting it. */
  account: 'signed_in' | 'not_signed_in' | 'unknown'
}
