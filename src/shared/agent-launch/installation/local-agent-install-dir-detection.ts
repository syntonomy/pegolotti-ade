import path from 'node:path'
import { resolveCliCommands } from '../../shell/command-resolution/node-cli-command-resolution'

// Why: detection may precede shell-PATH hydration, but the fallback stays bounded.
export async function detectCommandsInInstallDirs(
  commands: readonly string[],
  /** The PATH detection searched; defaults to this process's own. */
  pathEnv?: string,
  options?: { skipPathSearch?: boolean }
): Promise<Set<string>> {
  if (commands.length === 0) {
    return new Set()
  }
  try {
    const resolvedCommands = await resolveCliCommands(commands, {
      ...(pathEnv === undefined ? {} : { pathEnv }),
      ...(options?.skipPathSearch ? { skipPathSearch: true } : {})
    })
    return new Set(
      commands.filter((command) => path.isAbsolute(resolvedCommands.get(command) ?? command))
    )
  } catch {
    return new Set()
  }
}
