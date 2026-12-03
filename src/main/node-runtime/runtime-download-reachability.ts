import { errorMessage } from '../../shared/errors/error-message'
import { ReleaseMismatchError } from './runtime-archive-download'

export function unreachableArchiveError(
  archive: { label: string; url: string },
  cachePath: string,
  error: unknown,
  signal: AbortSignal | undefined
): unknown {
  const localFailure = error instanceof Error && 'code' in error && typeof error.code === 'string'
  if (signal?.aborted || error instanceof ReleaseMismatchError || localFailure) {
    return error
  }
  const cause = errorMessage(error)
  return new DesktopDownloadUnreachableError(
    `This computer couldn't download ${archive.label} from ${archive.url} (${cause}). ` +
      `Orca uploads ${archive.label} to the host from this computer, so the host doesn't need ` +
      `internet access, but this computer must reach that address once. Check this computer's ` +
      `network connection or proxy and connect again, set a mirror in Settings > Advanced > ` +
      `Network > Node.js download mirror, or download that file on another machine ` +
      `and copy it to ${cachePath}`,
    `${archive.url}: ${cause}`,
    error
  )
}

export class DesktopDownloadUnreachableError extends Error {
  constructor(
    message: string,
    readonly reason: string,
    cause: unknown
  ) {
    super(message, { cause })
    this.name = 'DesktopDownloadUnreachableError'
  }
}
