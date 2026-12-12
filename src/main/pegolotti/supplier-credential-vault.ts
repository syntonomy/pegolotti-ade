import { createHash } from 'node:crypto'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { SecretStore } from '../../shared/secure-storage/secret-store'
import type {
  PegolottiSupplierCredentialStatus,
  PegolottiSupplierCredentialVault
} from '../../shared/pegolotti-supplier-credentials'
import { writeFileAtomicallyAsync } from '../filesystem/atomic-file-publication'

const sealedSupplierCredential = z.strictObject({
  v: z.literal(1),
  supplierId: z.string(),
  origin: z.string(),
  identifier: z.string(),
  password: z.string(),
  savedAt: z.string()
})
type SealedSupplierCredential = z.infer<typeof sealedSupplierCredential>

export type SupplierStoredCredential = {
  identifier: string
  password: string
  // Marks this saved password as refused by the portal, so no later attempt submits it again.
  refuse?: () => Promise<void>
}

/** `os`: OS keyring; `obfuscated`: Linux basic_text built-in key; `unavailable`: no sealing. */
type SecretProtectionLevel = 'os' | 'obfuscated' | 'unavailable'

export class SupplierCredentialVault {
  private writes: Promise<void> = Promise.resolve()

  constructor(
    private readonly profileId: string,
    private readonly directory: string,
    private readonly secrets: SecretStore,
    private readonly protectionLevel: () => SecretProtectionLevel = () => 'unavailable'
  ) {}

  availability(): PegolottiSupplierCredentialVault {
    if (this.secrets.describeSealing?.().kind === 'os-keychain') {
      return 'available'
    }
    return this.protectionLevel() === 'obfuscated' ? 'obfuscated-only' : 'unavailable'
  }

  async status(
    supplierId: string,
    origin: string
  ): Promise<
    Pick<PegolottiSupplierCredentialStatus, 'saved' | 'identifier' | 'savedAt' | 'refused'>
  > {
    const record = await this.read(supplierId, origin)
    return record
      ? {
          saved: true,
          identifier: record.identifier,
          savedAt: record.savedAt,
          refused: await this.isRefused(record)
        }
      : { saved: false, identifier: null, savedAt: null, refused: false }
  }

  // Only the automatic sign-in module may call this.
  async readForSignIn(
    supplierId: string,
    origin: string
  ): Promise<SupplierStoredCredential | null> {
    const record = await this.read(supplierId, origin)
    if (!record || (await this.isRefused(record))) {
      return null
    }
    return {
      identifier: record.identifier,
      password: record.password,
      refuse: () => this.refuse(record)
    }
  }

  // Keyed to the refused record's savedAt, so newly saved credentials are never blocked by it.
  private refuse(record: SealedSupplierCredential): Promise<void> {
    return this.serialize(async () => {
      await mkdir(this.directory, { recursive: true, mode: 0o700 })
      await writeFileAtomicallyAsync(this.refusalPath(record.supplierId), record.savedAt, {
        mode: 0o600
      })
    })
  }

  private async isRefused(record: SealedSupplierCredential): Promise<boolean> {
    try {
      return (await readFile(this.refusalPath(record.supplierId), 'utf8')) === record.savedAt
    } catch {
      return false
    }
  }

  save(input: {
    supplierId: string
    origin: string
    identifier: string
    password: string
  }): Promise<void> {
    return this.serialize(async () => {
      if (this.availability() !== 'available') {
        throw new Error('supplier_credentials_vault_unavailable')
      }
      const record: SealedSupplierCredential = {
        v: 1,
        supplierId: input.supplierId,
        origin: input.origin,
        identifier: input.identifier,
        password: input.password,
        savedAt: new Date().toISOString()
      }
      let sealed: Buffer
      try {
        sealed = this.secrets.encryptString(JSON.stringify(record))
      } catch {
        throw new Error('supplier_credentials_vault_unavailable')
      }
      await mkdir(this.directory, { recursive: true, mode: 0o700 })
      await writeFileAtomicallyAsync(this.path(input.supplierId), sealed.toString('base64'), {
        mode: 0o600
      })
      await rm(this.refusalPath(input.supplierId), { force: true })
    })
  }

  forget(supplierId: string): Promise<void> {
    return this.serialize(async () => {
      await rm(this.path(supplierId), { force: true })
      await rm(this.refusalPath(supplierId), { force: true })
    })
  }

  forgetAll(): Promise<void> {
    return this.serialize(() => rm(this.directory, { recursive: true, force: true }))
  }

  private serialize(write: () => Promise<void>): Promise<void> {
    const next = this.writes.then(write)
    this.writes = next.catch(() => undefined)
    return next
  }

  // Keyed by supplier only, so forgetting works without decrypting; the origin is checked inside.
  private path(supplierId: string): string {
    return join(this.directory, `${this.key(supplierId)}.sealed`)
  }

  private refusalPath(supplierId: string): string {
    return join(this.directory, `${this.key(supplierId)}.refused`)
  }

  private key(supplierId: string): string {
    return createHash('sha256').update(`${this.profileId}\0${supplierId}`).digest('hex')
  }

  private async read(supplierId: string, origin: string): Promise<SealedSupplierCredential | null> {
    await this.writes
    if (this.availability() !== 'available') {
      return null
    }
    let contents: string
    try {
      contents = await readFile(this.path(supplierId), 'utf8')
    } catch {
      return null
    }
    let decoded: unknown
    try {
      decoded = JSON.parse(this.secrets.decryptString(Buffer.from(contents, 'base64')))
    } catch {
      return null
    }
    const record = sealedSupplierCredential.safeParse(decoded)
    return record.success && record.data.supplierId === supplierId && record.data.origin === origin
      ? record.data
      : null
  }
}
