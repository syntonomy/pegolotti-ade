import { mkdir, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { writeFileAtomicallyAsync } from '../filesystem/atomic-file-publication'
import type { SupplierArrivalStep } from './supplier-arrival-handover'

type LedgerFile = { version: 1; handed: Record<string, SupplierArrivalStep[]> }

const isStep = (value: unknown): value is SupplierArrivalStep =>
  value === 'orders' || value === 'invoices'

/** The supplier arrivals already handed to their agents, so a restart does not hand them again. */
export class SupplierArrivalLedger {
  private writing: Promise<void> = Promise.resolve()

  constructor(private readonly path: string) {}

  private async read(): Promise<LedgerFile['handed']> {
    let parsed: unknown
    try {
      parsed = JSON.parse(await readFile(this.path, 'utf-8'))
    } catch (error) {
      // A torn ledger only risks handing an arrival once more; it must not block later ones.
      if (
        error instanceof SyntaxError ||
        (error instanceof Error && 'code' in error && error.code === 'ENOENT')
      ) {
        return {}
      }
      throw error
    }
    const handed =
      parsed && typeof parsed === 'object' && 'handed' in parsed ? parsed.handed : undefined
    if (!handed || typeof handed !== 'object') {
      return {}
    }
    return Object.fromEntries(
      Object.entries(handed).map(([key, value]) => [
        key,
        Array.isArray(value) ? value.filter(isStep) : []
      ])
    )
  }

  async handedSteps(key: string): Promise<readonly SupplierArrivalStep[]> {
    await this.writing
    return (await this.read())[key] ?? []
  }

  recordStep(key: string, step: SupplierArrivalStep): Promise<void> {
    const write = this.writing.then(async () => {
      const handed = await this.read()
      const current = handed[key] ?? []
      if (current.includes(step)) {
        return
      }
      handed[key] = [...current, step]
      await mkdir(dirname(this.path), { recursive: true })
      const file: LedgerFile = { version: 1, handed }
      await writeFileAtomicallyAsync(this.path, `${JSON.stringify(file)}\n`)
    })
    this.writing = write.catch(() => undefined)
    return write
  }
}
