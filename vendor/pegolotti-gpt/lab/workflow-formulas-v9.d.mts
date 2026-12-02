import type {
  GptDispatchRegistry,
  GptDispatchScenario
} from '../../../src/main/pegolotti/gpt-dispatch/snapshot'

export function createRegistryV9(scenario: GptDispatchScenario): GptDispatchRegistry
export function registrySourceFingerprintV9(value: unknown): string
export function evaluateFormulaV9(formula: unknown): unknown
