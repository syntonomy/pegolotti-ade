import { createHash } from 'node:crypto'
import { observeSupplierPortalPacing } from './supplier-portal-pass'
import { newQuickJSAsyncWASMModuleFromVariant, type QuickJSHandle } from 'quickjs-emscripten-core'
import variant from '@jitl/quickjs-singlefile-cjs-release-asyncify'
import type { ConnectorProgram } from '../../shared/pegolotti-connector-program'
import {
  connectorProgramSchema,
  connectorProgramReadManyPathsSchema
} from '../../shared/pegolotti-connector-program'
import { distributionChannel } from '../../shared/distribution/distribution-policy'
import { selectConnectorProgramHtml } from './connector-program-html'
import {
  SupplierPortalContractError,
  SupplierPortalHttpError,
  SupplierPortalPacingPause,
  SupplierPortalTransportError,
  SupplierPaginationError,
  SupplierPortalContextError
} from './supplier-failure-log'
import { SupplierLoginRequired } from './supplier-adapter'
import { connectorProgramFailureDiagnostic } from './connector-program-failure-diagnostic'
import {
  copyConnectorProgramSourcePosition,
  recordConnectorProgramSourcePosition
} from './connector-program-source-position'

function nativeBrokerError(error: unknown): error is Error {
  return (
    error instanceof SupplierLoginRequired ||
    error instanceof SupplierPortalHttpError ||
    error instanceof SupplierPortalPacingPause ||
    error instanceof SupplierPortalTransportError ||
    error instanceof SupplierPaginationError ||
    error instanceof SupplierPortalContextError ||
    error instanceof SupplierPortalContractError
  )
}

const identities = new Map<string, string>()
const maximumJsonBytes = 8 * 1024 * 1024
export function connectorProgramIdentity(program: ConnectorProgram): string {
  const serialized = JSON.stringify(program)
  let identity = identities.get(serialized)
  if (!identity) {
    identity = createHash('sha256').update(serialized).digest('hex')
    if (identities.size >= 128) {
      identities.delete(identities.keys().next().value!)
    }
    identities.set(serialized, identity)
  }
  return identity
}

export type ConnectorProgramBroker = {
  read?: (path: string, assertActive: () => void) => Promise<unknown>
  readMany?: (paths: string[], assertActive: () => void) => Promise<unknown>
  render?: (path: string) => Promise<unknown>
  write?: (request: unknown, assertActive: () => void) => Promise<unknown>
  resolve?: (request: unknown) => string
}

function serialized(value: unknown): string {
  const json = JSON.stringify(value)
  if (json === undefined || Buffer.byteLength(json) > maximumJsonBytes) {
    throw new Error('program-json-limit')
  }
  return json
}

export async function runConnectorProgram(
  definition: ConnectorProgram,
  input: unknown,
  broker: ConnectorProgramBroker = {}
): Promise<unknown> {
  if (distributionChannel === 'mac-app-store') {
    throw new SupplierPortalContractError(
      'Les programmes fournisseur ne sont pas disponibles dans cette édition.'
    )
  }
  const program = connectorProgramSchema.parse(definition)
  const identity = connectorProgramIdentity(program)
  const module = await newQuickJSAsyncWASMModuleFromVariant(variant)
  const vm = module.newContext()
  const runtime = vm.runtime
  runtime.setMemoryLimit(64 * 1024 * 1024)
  runtime.setMaxStackSize(512 * 1024)
  // Waits the portal asked for extend the deadline; CPU and operation limits stay strict.
  let deadline = Date.now() + 120_000
  const started = performance.now()
  let waiting = 0
  let interrupts = 0
  let operations = 0
  let active = true
  const nativeErrors = new Map<QuickJSHandle, Error>()
  const assertActive = () => {
    if (!active || Date.now() >= deadline) {
      throw new Error('program-deadline')
    }
  }
  runtime.setInterruptHandler(
    () =>
      Date.now() >= deadline ||
      performance.now() - started - waiting > 2000 ||
      ++interrupts > 250_000
  )
  const assertBudget = () => {
    if (Date.now() >= deadline || ++operations > 1000) {
      throw new Error('program-operation-limit')
    }
  }
  try {
    for (const name of ['read', 'readMany', 'render', 'write'] as const) {
      vm.newAsyncifiedFunction(`__${name}`, async (handle) => {
        try {
          assertBudget()
          const argument: unknown = JSON.parse(vm.getString(handle))
          const fn = broker[name]
          if (!fn) {
            throw new Error('program-operation-unavailable')
          }
          const batch =
            name === 'readMany'
              ? connectorProgramReadManyPathsSchema.safeParse(argument)
              : undefined
          const request =
            name === 'write'
              ? argument
              : name === 'readMany'
                ? batch?.success
                  ? batch.data
                  : null
                : typeof argument === 'string'
                  ? argument
                  : null
          if (request === null) {
            throw new Error('program-operation-invalid')
          }
          const waitStarted = performance.now()
          let timer: ReturnType<typeof setTimeout> | undefined
          try {
            const pending = observeSupplierPortalPacing(
              (waitedMs) => {
                deadline += waitedMs
              },
              () =>
                name === 'write'
                  ? broker.write!(request, assertActive)
                  : name === 'readMany' && batch?.success
                    ? broker.readMany!(batch.data, assertActive)
                    : typeof request === 'string' && name === 'read'
                      ? broker.read!(request, assertActive)
                      : typeof request === 'string' && name === 'render'
                        ? broker.render!(request)
                        : Promise.reject(new Error('program-operation-invalid'))
            )
            const result = await Promise.race([
              pending,
              new Promise<never>((_resolve, reject) => {
                const arm = (): void => {
                  timer = setTimeout(
                    () => (Date.now() >= deadline ? reject(new Error('program-deadline')) : arm()),
                    Math.max(1, deadline - Date.now())
                  )
                }
                arm()
              })
            ])
            return vm.newString(serialized(result))
          } finally {
            waiting += performance.now() - waitStarted
            if (timer) {
              clearTimeout(timer)
            }
          }
        } catch (error) {
          const native = nativeBrokerError(error)
          const reason = native
            ? 'program-broker-rejected'
            : (connectorProgramFailureDiagnostic(error) ?? 'program-broker-rejected')
          const failure = vm.newError(reason)
          const scoped = native
            ? error
            : error instanceof Error && 'connectorProgramRoute' in error
              ? Object.assign(
                  new SupplierPortalContractError(
                    `Le programme fournisseur ${identity.slice(0, 12)} n’a pas satisfait son contrat (${reason}).`
                  ),
                  { connectorProgramRoute: error.connectorProgramRoute }
                )
              : undefined
          if (scoped) {
            nativeErrors.set(failure.dup(), scoped)
          }
          return { error: failure }
        }
      }).consume((handle) => vm.setProp(vm.global, `__${name}`, handle))
    }
    vm.newFunction('__resolve', (request) => {
      try {
        assertBudget()
        if (!broker.resolve) {
          throw new Error('program-resolve-unavailable')
        }
        return vm.newString(serialized(broker.resolve(JSON.parse(vm.getString(request)))))
      } catch {
        return { error: vm.newError('program-resolve-rejected') }
      }
    }).consume((handle) => vm.setProp(vm.global, '__resolve', handle))
    vm.newFunction('__select', (html, selector) => {
      try {
        assertBudget()
        const result = selectConnectorProgramHtml(
          vm.getString(html),
          JSON.parse(vm.getString(selector))
        )
        return vm.newString(serialized(result))
      } catch {
        return { error: vm.newError('program-html-rejected') }
      }
    }).consume((handle) => vm.setProp(vm.global, '__select', handle))
    const prefix = `
      globalThis.Date = undefined; globalThis.Promise = undefined;
      globalThis.eval = undefined; globalThis.Function = undefined;
      Math.random = undefined; Object.freeze(Math);
      JSON.stringify((function(input, broker) { 'use strict';\n`
    const source = `${prefix}${program.source}\n})(
        JSON.parse(${JSON.stringify(serialized(input))}), Object.freeze({
          read: path => JSON.parse(__read(JSON.stringify(path))),
          readMany: paths => JSON.parse(__readMany(JSON.stringify(paths))),
          resolve: (value, base) => JSON.parse(__resolve(JSON.stringify({value,base}))),
          render: path => JSON.parse(__render(JSON.stringify(path))),
          write: request => JSON.parse(__write(JSON.stringify(request))),
          select: (html, selector) => JSON.parse(__select(html, JSON.stringify(selector)))
        })
      ));`
    const result = await vm.evalCodeAsync(source, `connector-${identity}.js`, { type: 'global' })
    if (result.error) {
      const native = [...nativeErrors].find(([handle]) => vm.sameValue(result.error, handle))?.[1]
      if (native) {
        result.error.dispose()
        throw native
      }
      const name = vm.getProp(result.error, 'name').consume(vm.getString)
      const message = vm.getProp(result.error, 'message').consume(vm.getString)
      const stack = vm.getProp(result.error, 'stack').consume(vm.getString)
      result.error.dispose()
      const nativeCode = connectorProgramFailureDiagnostic(new Error(message))
      const reason = nativeCode
        ? nativeCode
        : message === 'interrupted'
          ? 'program-execution-limit'
          : ['SyntaxError', 'TypeError', 'RangeError', 'ReferenceError', 'InternalError'].includes(
                name
              )
            ? `program-${name.toLowerCase()}`
            : 'program-execution-failed'
      const failure = new Error(reason)
      recordConnectorProgramSourcePosition(failure, stack, identity, program.source, prefix)
      throw failure
    }
    try {
      const output = vm.getString(result.value)
      if (Buffer.byteLength(output) > maximumJsonBytes) {
        throw new Error('program-output-limit')
      }
      return JSON.parse(output)
    } finally {
      result.value.dispose()
    }
  } catch (error) {
    if ([...nativeErrors.values()].some((native) => native === error)) {
      throw error
    }
    const reason = connectorProgramFailureDiagnostic(error) ?? 'program-output-invalid'
    const failure = new SupplierPortalContractError(
      `Le programme fournisseur ${identity.slice(0, 12)} n’a pas satisfait son contrat (${reason}).`
    )
    copyConnectorProgramSourcePosition(error, failure)
    throw failure
  } finally {
    active = false
    for (const handle of nativeErrors.keys()) {
      handle.dispose()
    }
    vm.dispose()
  }
}
