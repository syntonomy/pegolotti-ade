import { isMacAppStoreBuild } from '../../shared/mac-app-store'
import type { ManagedRuntimeInstallState } from '../../shared/agent-launch/installation/managed-runtime-install'
import type { InstalledRuntimeRelease, ManagedRuntime } from './managed-runtime-release'

export type ManagedRuntimeInstalledFacts = Omit<
  ManagedRuntimeInstallState,
  'agent' | 'revision' | 'operation'
>

export function assertManagedRuntimeAccess(
  runtime: ManagedRuntime,
  operation: 'read' | 'write'
): void {
  if (operation === 'read') {
    if ((process.mas || isMacAppStoreBuild) && !runtime.bundled) {
      throw new Error(
        `${runtime.label} is not bundled with this Mac App Store edition. Additional agent runtimes cannot be downloaded or installed.`
      )
    }
    return
  }
  if (process.mas || isMacAppStoreBuild || runtime.bundled) {
    throw new Error(
      `${runtime.label} cannot be installed or removed separately in this Mac App Store edition. Update the app through the Mac App Store.`
    )
  }
}

export class BundledRuntimeInstallation {
  private validation: { folder: string; version: string; read: Promise<void> } | null = null

  constructor(
    private readonly bundled: NonNullable<ManagedRuntime['bundled']>,
    private readonly onRelease?: (folder: string | null) => void
  ) {
    void this.status().catch((error: unknown) => {
      console.warn('[managed-runtime] bundled runtime unavailable:', error)
    })
  }

  async status(): Promise<ManagedRuntimeInstalledFacts> {
    const release = await this.readRelease()
    this.onRelease?.(release.folder)
    return {
      available: true,
      version: release.version,
      installedVersion: release.version,
      installedCurrent: true,
      canRemove: false,
      source: 'managed'
    }
  }

  private async readRelease(): Promise<InstalledRuntimeRelease> {
    const release = await this.bundled.resolve()
    if (this.validation?.folder !== release.folder || this.validation.version !== release.version) {
      const read = this.bundled.validate(release, AbortSignal.timeout(60_000))
      this.validation = { folder: release.folder, version: release.version, read }
      read.catch(() => {
        if (this.validation?.read === read) {
          this.validation = null
        }
      })
    }
    await this.validation.read
    return release
  }
}
