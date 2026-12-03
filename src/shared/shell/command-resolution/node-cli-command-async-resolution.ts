import { runCliFsReadsAsync } from './cli-fs-reads'
import {
  cliCommandLookup,
  executableCommandLookup,
  type ResolveCommandOptions
} from './node-cli-command-resolution'

/** resolveCliCommand with every filesystem read off the event loop. */
export function resolveCliCommandAsync(
  commandName: string,
  options: ResolveCommandOptions = {}
): Promise<string> {
  return runCliFsReadsAsync(cliCommandLookup(commandName, options))
}

export function resolveExecutableCommandAsync(
  command: string,
  options: ResolveCommandOptions = {}
): Promise<string | null> {
  return runCliFsReadsAsync(executableCommandLookup(command, options))
}
