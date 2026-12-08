import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  _resetSecretStoreForTests,
  setSecretStore
} from '../../../../shared/secure-storage/secret-store'
import type { CdpCookie } from '../browser-cdp-cookie'

const { appGetPath, fromPartition } = vi.hoisted(() => ({
  appGetPath: vi.fn(),
  fromPartition: vi.fn()
}))

vi.mock('electron', () => ({
  app: { getPath: appGetPath },
  session: { fromPartition }
}))
vi.mock('../browser-cookie-debugger-session', () => ({
  openCookieDebuggerSession: (target: object) => ({
    attach: async () => ({
      debugger: {
        sendCommand: async (method: string) => {
          const jar = sessions.get(target)
          if (!jar || method !== 'Network.getAllCookies') {
            throw new Error('Unsupported synthetic cookie command')
          }
          return {
            cookies: (await jar.get({})).map((cookie) => ({ ...cookie, sameSite: 'Lax' }))
          }
        }
      }
    }),
    dispose: () => {}
  })
}))

type SyntheticCookie = {
  name: string
  value: string
  domain: string
  path: string
  hostOnly: boolean
  secure: boolean
  httpOnly: boolean
  session: boolean
  sameSite: 'lax'
}

class SyntheticCookies extends EventEmitter {
  private values: SyntheticCookie[] = []

  async get(_filter: object): Promise<SyntheticCookie[]> {
    return this.values.map((cookie) => ({ ...cookie }))
  }

  async set(details: Record<string, unknown>): Promise<void> {
    const cookie: SyntheticCookie = {
      name: String(details.name),
      value: String(details.value),
      domain: String(details.domain ?? new URL(String(details.url)).hostname),
      path: String(details.path ?? '/'),
      hostOnly: details.domain === undefined,
      secure: details.secure === true,
      httpOnly: details.httpOnly === true,
      session: true,
      sameSite: 'lax'
    }
    this.values = this.values.filter((value) => value.name !== cookie.name)
    this.values.push(cookie)
    this.emit('changed', {}, cookie, 'explicit', false)
  }

  async remove(_url: string, name: string): Promise<void> {
    const removed = this.values.filter((cookie) => cookie.name === name)
    this.values = this.values.filter((cookie) => cookie.name !== name)
    for (const cookie of removed) {
      this.emit('changed', {}, cookie, 'explicit', true)
    }
  }
}

const sessions = new Map<object, SyntheticCookies>()
const partitions = new Map<string, { cookies: SyntheticCookies }>()
const PARTITION_ONE =
  'persist:pegolotti-supplier-one-9a13cbbc3edcbbc13ffa703a5d0fe2270f187fefa81043a8879ae17325a940bc'
const PARTITION_TWO =
  'persist:pegolotti-supplier-two-9a13cbbc3edcbbc13ffa703a5d0fe2270f187fefa81043a8879ae17325a940bc'
const OTHER_PROFILE_PARTITION =
  'persist:pegolotti-supplier-one-31cdc375b1f952d8d001504330922f32f8878cce66641eef77f076b7a007b284'

let root: string

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
  root = mkdtempSync(join(tmpdir(), 'orca-supplier-session-cookies-'))
  appGetPath.mockReset().mockReturnValue(root)
  partitions.clear()
  sessions.clear()
  fromPartition.mockReset().mockImplementation((partition: string) => {
    let target = partitions.get(partition)
    if (!target) {
      target = { cookies: new SyntheticCookies() }
      partitions.set(partition, target)
      sessions.set(target, target.cookies)
    }
    return target
  })
  setSecretStore({
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(`test-sealed:${Buffer.from(plain).toString('base64')}`),
    decryptString: (cipher) => {
      const sealed = cipher.toString()
      if (!sealed.startsWith('test-sealed:')) {
        throw new Error('Invalid synthetic ciphertext')
      }
      return Buffer.from(sealed.slice('test-sealed:'.length), 'base64').toString()
    },
    describeProtectionGap: () => null
  })
})

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  _resetSecretStoreForTests()
  rmSync(root, { recursive: true, force: true })
})

function savedCookie(value: string): CdpCookie {
  return {
    name: 'portal-session',
    value,
    domain: 'portal.example',
    path: '/',
    secure: true,
    httpOnly: true,
    session: true,
    sameSite: 'Lax'
  }
}

it('restores sealed supplier cookies into their own jars independently of the active browser profile', async () => {
  const { restoreSupplierPortalSessionCookies } = await import('./browser-session-cookie-restore')
  const {
    configureBrowserSessionCookieSnapshots,
    supplierSnapshotPath,
    writeSessionCookieSnapshot
  } = await import('./browser-session-cookie-snapshot-file')
  const directory = join(root, 'profile-one')
  const otherDirectory = join(root, 'profile-two')
  const first = supplierSnapshotPath('profile-one', PARTITION_ONE, directory)
  const second = supplierSnapshotPath('profile-one', PARTITION_TWO, directory)
  const otherProfile = supplierSnapshotPath('profile-two', OTHER_PROFILE_PARTITION, otherDirectory)
  expect(dirname(first)).toBe(join(directory, 'browser-session-cookies', 'supplier-partitions'))
  expect(() => supplierSnapshotPath('profile-two', PARTITION_ONE, otherDirectory)).toThrow()
  expect(() => supplierSnapshotPath('../escape', PARTITION_ONE, directory)).toThrow()
  await writeSessionCookieSnapshot(first, [savedCookie('first-supplier-session')])
  await writeSessionCookieSnapshot(second, [savedCookie('second-supplier-session')])
  await writeSessionCookieSnapshot(otherProfile, [savedCookie('other-profile-session')])
  expect(readFileSync(first, 'utf8')).not.toContain('first-supplier-session')

  configureBrowserSessionCookieSnapshots(join(root, 'unrelated-active-profile'))
  await restoreSupplierPortalSessionCookies('profile-one', PARTITION_ONE, directory)
  await restoreSupplierPortalSessionCookies('profile-one', PARTITION_TWO, directory)
  await restoreSupplierPortalSessionCookies('profile-two', OTHER_PROFILE_PARTITION, otherDirectory)

  expect((await partitions.get(PARTITION_ONE)!.cookies.get({})).map(({ value }) => value)).toEqual([
    'first-supplier-session'
  ])
  expect((await partitions.get(PARTITION_TWO)!.cookies.get({})).map(({ value }) => value)).toEqual([
    'second-supplier-session'
  ])
  expect(
    (await partitions.get(OTHER_PROFILE_PARTITION)!.cookies.get({})).map(({ value }) => value)
  ).toEqual(['other-profile-session'])
})

it('keeps supplier sign-out through another restore request and the quit snapshot', async () => {
  const { restoreSupplierPortalSessionCookies, flushBrowserSessionCookiesOnQuit } =
    await import('./browser-session-cookie-restore')
  const { supplierSnapshotPath, writeSessionCookieSnapshot } =
    await import('./browser-session-cookie-snapshot-file')
  const directory = join(root, 'profile-one')
  const file = supplierSnapshotPath('profile-one', PARTITION_ONE, directory)
  await writeSessionCookieSnapshot(file, [savedCookie('signed-in-session')])
  await restoreSupplierPortalSessionCookies('profile-one', PARTITION_ONE, directory)
  const cookies = partitions.get(PARTITION_ONE)!.cookies
  expect((await cookies.get({})).map(({ value }) => value)).toEqual(['signed-in-session'])

  await cookies.remove('https://portal.example/', 'portal-session')
  await restoreSupplierPortalSessionCookies('profile-one', PARTITION_ONE, directory)
  expect(await cookies.get({})).toEqual([])
  await flushBrowserSessionCookiesOnQuit()
  expect(existsSync(file)).toBe(false)
  await restoreSupplierPortalSessionCookies('profile-one', PARTITION_ONE, directory)
  expect(await cookies.get({})).toEqual([])
})

it('saves a first supplier sign-in and restores it in a new launch', async () => {
  const { restoreSupplierPortalSessionCookies, flushBrowserSessionCookiesOnQuit } =
    await import('./browser-session-cookie-restore')
  const { supplierSnapshotPath } = await import('./browser-session-cookie-snapshot-file')
  const directory = join(root, 'profile-one')
  const file = supplierSnapshotPath('profile-one', PARTITION_ONE, directory)
  await restoreSupplierPortalSessionCookies('profile-one', PARTITION_ONE, directory)
  await partitions.get(PARTITION_ONE)!.cookies.set({
    url: 'https://portal.example/',
    name: 'portal-session',
    value: 'fresh-sign-in',
    secure: true,
    httpOnly: true
  })
  await vi.advanceTimersByTimeAsync(30_000)
  expect(existsSync(file)).toBe(true)
  expect(readFileSync(file, 'utf8')).not.toContain('fresh-sign-in')
  await flushBrowserSessionCookiesOnQuit()

  vi.resetModules()
  partitions.clear()
  sessions.clear()
  const restarted = await import('./browser-session-cookie-restore')
  await restarted.restoreSupplierPortalSessionCookies('profile-one', PARTITION_ONE, directory)
  expect((await partitions.get(PARTITION_ONE)!.cookies.get({})).map(({ value }) => value)).toEqual([
    'fresh-sign-in'
  ])
})
