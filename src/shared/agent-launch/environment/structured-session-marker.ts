/** Nonidentifying child marker; current CLIs prefer injected session IDs. Retain it both for old children without IDs
 * and old CLIs that refuse by marker. A structured session has no pane: implicit guesses hit siblings and orchestration check is destructive by default. */
export const ORCA_STRUCTURED_SESSION_ENV = 'ORCA_STRUCTURED_SESSION'

/** Set on commands run by the installed app's own agents; packaging scripts refuse to rebuild Pegolotti under it. */
export const PEGOLOTTI_INSTALLED_APP_AGENT_ENV = 'PEGOLOTTI_INSTALLED_APP_AGENT'

export function hasStructuredSessionMarker(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env[ORCA_STRUCTURED_SESSION_ENV] ?? '').length > 0
}
