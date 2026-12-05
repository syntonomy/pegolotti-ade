import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'

const preferencesSchema = z.object({
  version: z.literal(1),
  mode: z.enum(['pegolotti', 'extension']),
  port: z.number().int().min(0).max(65535),
  device: z
    .object({
      id: z.string().uuid(),
      name: z.string().min(1).max(80),
      pairedAt: z.number().int().positive(),
      tokenHash: z.string().regex(/^[a-f0-9]{64}$/),
      origin: z.string().regex(/^chrome-extension:\/\/[a-p]{32}$/)
    })
    .nullable()
})

export type SupplierBrowserPreferences = z.infer<typeof preferencesSchema>

export class SupplierBrowserPreferenceStore {
  private saving = Promise.resolve()

  constructor(private readonly directory: string) {}

  async read(): Promise<SupplierBrowserPreferences> {
    try {
      return preferencesSchema.parse(JSON.parse(await readFile(this.path, 'utf8')))
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
        throw new Error('La configuration de l’extension Pegolotti est illisible.')
      }
      return { version: 1, mode: 'pegolotti', port: 0, device: null }
    }
  }

  save(preferences: SupplierBrowserPreferences): Promise<void> {
    const body = JSON.stringify(preferencesSchema.parse(preferences))
    const next = this.saving
      .catch(() => {})
      .then(async () => {
        await mkdir(this.directory, { recursive: true })
        const temporary = `${this.path}.tmp`
        await writeFile(temporary, body, { mode: 0o600 })
        await rename(temporary, this.path)
      })
    this.saving = next
    return next
  }

  private get path(): string {
    return join(this.directory, 'browser-extension.json')
  }
}
