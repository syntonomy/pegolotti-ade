import { mkdir, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { writeFileAtomicallyAsync } from '../filesystem/atomic-file-publication'

/** A small JSON record whose updates run one after another and publish atomically. */
export class SerializedJsonFile<T> {
  private writing: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly path: string,
    // Receives undefined for a missing or torn file, which must not block later writes.
    private readonly parse: (value: unknown) => T
  ) {}

  private async load(): Promise<T> {
    let parsed: unknown
    try {
      parsed = JSON.parse(await readFile(this.path, 'utf-8'))
    } catch (error) {
      if (
        error instanceof SyntaxError ||
        (error instanceof Error && 'code' in error && error.code === 'ENOENT')
      ) {
        return this.parse(undefined)
      }
      throw error
    }
    return this.parse(parsed)
  }

  async read(): Promise<T> {
    await this.writing
    return this.load()
  }

  /** Writes the changed record; a null change keeps the file as it is. */
  update(change: (current: T) => T | null): Promise<T> {
    const write = this.writing.then(async () => {
      const current = await this.load()
      const next = change(current)
      if (next === null) {
        return current
      }
      await mkdir(dirname(this.path), { recursive: true })
      await writeFileAtomicallyAsync(this.path, `${JSON.stringify(next)}\n`)
      return next
    })
    this.writing = write.catch(() => undefined)
    return write
  }
}
