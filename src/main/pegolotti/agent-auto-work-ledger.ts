import {
  PEGOLOTTI_AUTO_WORK_AGENTS,
  type PegolottiAgentAutoWork,
  type PegolottiAutoWorkAgent
} from '../../shared/pegolotti-agent-auto-work'
import { SerializedJsonFile } from './serialized-json-file'

export type AgentAutoWorkMemory = {
  /** When each trigger key was last handed to its agent, in epoch milliseconds. */
  handed: Record<string, number>
  /** The last terms or prices each trigger compared against. */
  observed: Record<string, string>
}
type LedgerFile = AgentAutoWorkMemory & { version: 1; disabled: PegolottiAutoWorkAgent[] }

// Older hand-overs only matter for the weekly delivery-terms check.
const keptForMs = 14 * 24 * 60 * 60_000

const isAgent = (value: unknown): value is PegolottiAutoWorkAgent =>
  PEGOLOTTI_AUTO_WORK_AGENTS.some((agent) => agent === value)

function record<T>(value: unknown, accept: (entry: unknown) => entry is T): Record<string, T> {
  return value && typeof value === 'object'
    ? Object.fromEntries(
        Object.entries(value).filter((entry): entry is [string, T] => accept(entry[1]))
      )
    : {}
}

function readLedger(parsed: unknown): LedgerFile {
  const file: Record<string, unknown> =
    parsed && typeof parsed === 'object' ? Object.fromEntries(Object.entries(parsed)) : {}
  return {
    version: 1,
    disabled: Array.isArray(file.disabled) ? file.disabled.filter(isAgent) : [],
    handed: record(
      file.handed,
      (entry): entry is number => typeof entry === 'number' && Number.isFinite(entry)
    ),
    observed: record(file.observed, (entry): entry is string => typeof entry === 'string')
  }
}

/** The owner's automatic-work switches and what each trigger already handed or compared. */
export class AgentAutoWorkLedger {
  private readonly file: SerializedJsonFile<LedgerFile>

  constructor(path: string) {
    this.file = new SerializedJsonFile(path, readLedger)
  }

  async settings(): Promise<PegolottiAgentAutoWork> {
    const { disabled } = await this.file.read()
    const enabled = (agent: PegolottiAutoWorkAgent) => !disabled.includes(agent)
    return {
      conditions: enabled('conditions'),
      purchasing: enabled('purchasing'),
      suppliers: enabled('suppliers'),
      products: enabled('products')
    }
  }

  async setEnabled(agent: PegolottiAutoWorkAgent, enabled: boolean): Promise<void> {
    await this.file.update((file) =>
      enabled === !file.disabled.includes(agent)
        ? null
        : {
            ...file,
            disabled: enabled
              ? file.disabled.filter((entry) => entry !== agent)
              : [...file.disabled, agent]
          }
    )
  }

  async memory(): Promise<AgentAutoWorkMemory> {
    const { handed, observed } = await this.file.read()
    return { handed, observed }
  }

  async remember(
    change: { handed?: readonly string[]; observed?: Record<string, string> },
    now: number
  ) {
    await this.file.update((file) => ({
      ...file,
      handed: Object.fromEntries([
        ...Object.entries(file.handed).filter(([, at]) => now - at < keptForMs),
        ...(change.handed ?? []).map((key) => [key, now] as const)
      ]),
      observed: { ...file.observed, ...change.observed }
    }))
  }
}
