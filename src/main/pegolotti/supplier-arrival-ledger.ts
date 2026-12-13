import type { SupplierArrivalStep } from './supplier-arrival-handover'
import { SerializedJsonFile } from './serialized-json-file'

type Handed = Record<string, SupplierArrivalStep[]>
type LedgerFile = { version: 1; handed: Handed }

const isStep = (value: unknown): value is SupplierArrivalStep =>
  value === 'orders' || value === 'invoices'

function readLedger(parsed: unknown): LedgerFile {
  const handed =
    parsed && typeof parsed === 'object' && 'handed' in parsed ? parsed.handed : undefined
  if (!handed || typeof handed !== 'object') {
    return { version: 1, handed: {} }
  }
  return {
    version: 1,
    handed: Object.fromEntries(
      Object.entries(handed).map(([key, value]) => [
        key,
        Array.isArray(value) ? value.filter(isStep) : []
      ])
    )
  }
}

/** The supplier arrivals already handed to their agents, so a restart does not hand them again. */
export class SupplierArrivalLedger {
  private readonly file: SerializedJsonFile<LedgerFile>

  constructor(path: string) {
    this.file = new SerializedJsonFile(path, readLedger)
  }

  async handedSteps(key: string): Promise<readonly SupplierArrivalStep[]> {
    return (await this.file.read()).handed[key] ?? []
  }

  async recordStep(key: string, step: SupplierArrivalStep): Promise<void> {
    await this.file.update(({ handed }) => {
      const current = handed[key] ?? []
      return current.includes(step)
        ? null
        : { version: 1, handed: { ...handed, [key]: [...current, step] } }
    })
  }
}
