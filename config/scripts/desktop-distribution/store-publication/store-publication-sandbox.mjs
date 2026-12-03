import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import {
  _electron,
  inspectPublicationRuntime,
  publicationLaunchOptions,
  repository
} from './store-publication-runtime.mjs'
import {
  publicationSandboxFiles,
  scheduleBootstrapCleanup
} from './store-publication-sandbox-files.mjs'

const execute = promisify(execFile)
const markerName = '.pegolotti-publication-owner.json'
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')

function requestFor(spec, operation, input = {}) {
  return { root: spec.profilePath, sourceCommit: spec.sourceCommit, operation, ...input }
}

async function closeBootstrap(application) {
  const child = application.process()
  try {
    await application.close()
  } catch (error) {
    if (
      !(error instanceof Error) ||
      !/^(?:electronApplication\.(?:evaluate|close): )?Resulting promise was garbage collected\.$/.test(
        error.message
      ) ||
      child.exitCode !== 0 ||
      child.signalCode !== null
    ) {
      throw error
    }
  }
  assert.equal(child.exitCode, 0, 'The sandbox bootstrap did not exit normally')
  assert.equal(child.signalCode, null, 'The sandbox bootstrap exited on a signal')
}

async function withSandboxBootstrap(spec, operation) {
  assert.equal(spec.channel, 'mac-app-store')
  assert.equal(process.platform, 'darwin')
  assert.equal(
    dirname(spec.profilePath),
    join(homedir(), 'Library/Containers/com.pegolotti.ade/Data/Library/Application Support')
  )
  const nonce = randomUUID()
  const owner = {
    kind: 'pegolotti-store-publication',
    role: 'transport-bootstrap',
    nonce,
    sourceCommit: spec.sourceCommit,
    channel: spec.channel,
    locale: 'bootstrap',
    profilePath: join(spec.profilePath, `.bootstrap-${nonce}.noindex`),
    fictitiousData: true
  }
  const application = await _electron.launch(publicationLaunchOptions(spec, owner))
  let owned = false
  let output = ''
  let stage = 'first-window'
  application.process().stdout.on('data', (chunk) => {
    output += String(chunk)
  })
  application.process().stderr.on('data', (chunk) => {
    output += String(chunk)
  })
  try {
    const page = await application.firstWindow()
    await page.waitForFunction(() => Boolean(window.api?.app?.awaitFirstWindowStartupServices))
    await page.evaluate(() => window.api.app.awaitFirstWindowStartupServices())
    stage = 'runtime-proof'
    await inspectPublicationRuntime(application, spec, owner)
    stage = 'claim-bootstrap'
    await application.evaluate(
      publicationSandboxFiles,
      requestFor(spec, 'claim-bootstrap', { owner })
    )
    owned = true
    stage = 'profile-operation'
    return await operation(application)
  } catch (error) {
    await writeFile(join(spec.outputDirectory, `bootstrap-${nonce}-failure.log`), output, {
      mode: 0o600
    })
    error.message = `Sandbox bootstrap ${stage}: ${error.message}`
    throw error
  } finally {
    try {
      if (owned) {
        await application.evaluate(scheduleBootstrapCleanup, owner)
      }
    } finally {
      await closeBootstrap(application)
    }
    if (owned) {
      const deadline = Date.now() + 20000
      let cleanup
      while (Date.now() < deadline) {
        cleanup = output
          .split(/\r?\n/)
          .filter((line) => line.startsWith('PUBLICATION_BOOTSTRAP_CLEANUP:'))
          .map((line) => JSON.parse(line.slice('PUBLICATION_BOOTSTRAP_CLEANUP:'.length)))
          .find((receipt) => receipt.nonce === nonce)
        if (cleanup) {
          break
        }
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      assert.equal(cleanup?.removed, true, 'The marked sandbox bootstrap was retained for review')
    }
  }
}

export function ownSandboxPublicationProfile(spec, locale) {
  return withSandboxBootstrap(spec, (application) =>
    application.evaluate(
      publicationSandboxFiles,
      requestFor(spec, 'own', {
        locale,
        nonce: randomUUID(),
        captureOwned: spec.mode === 'capture-owned'
      })
    )
  )
}

export function removeSandboxPublicationProfile(spec, owner) {
  return withSandboxBootstrap(spec, (application) =>
    application.evaluate(publicationSandboxFiles, requestFor(spec, 'remove-owned', { owner }))
  )
}

export function publicationSandboxSeed(application, spec, owner, seed) {
  return application.evaluate(
    publicationSandboxFiles,
    requestFor(spec, seed === undefined ? 'read-seed' : 'write-seed', { owner, seed })
  )
}

async function collectCopy(directory, prefix) {
  const files = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    const name = `${prefix}/${entry.name}`
    const info = await lstat(path)
    assert(!info.isSymbolicLink(), 'Supplier copy cannot contain symlinks')
    if (info.isDirectory()) {
      files.push(...(await collectCopy(path, name)))
    } else {
      assert(info.isFile() && info.nlink === 1)
      const bytes = await readFile(path)
      files.push({ name, sha256: hash(bytes), base64: bytes.toString('base64') })
    }
  }
  return files.sort((left, right) => left.name.localeCompare(right.name))
}

export async function seedSandboxPublicationSupplier(spec, owner) {
  return withSandboxBootstrap(spec, async (application) => {
    const snapshot = await application.evaluate(
      publicationSandboxFiles,
      requestFor(spec, 'snapshot', { owner })
    )
    const runtimeRoot = join(repository, '.build/pegolotti-store-publication.noindex')
    await mkdir(runtimeRoot, { recursive: true, mode: 0o700 })
    const scratchRoot = await realpath(await mkdtemp(join(runtimeRoot, 'sandbox-supplier-')))
    const scratch = join(scratchRoot, 'profile.noindex')
    await mkdir(scratch, { mode: 0o700 })
    const temporaryOwner = { ...owner, nonce: randomUUID(), profilePath: scratch }
    try {
      await writeFile(join(scratch, markerName), JSON.stringify(temporaryOwner), {
        flag: 'wx',
        mode: 0o600
      })
      await writeFile(join(scratch, 'publication-seed.json'), JSON.stringify(snapshot.seed), {
        flag: 'wx',
        mode: 0o600
      })
      const business = join(scratch, 'profiles', snapshot.seed.profileId, 'pegolotti-ade')
      for (const file of snapshot.files) {
        assert(file.name.startsWith('business/') && !file.name.split('/').includes('..'))
        const destination = join(business, file.name.slice('business/'.length))
        const bytes = Buffer.from(file.base64, 'base64')
        assert.equal(hash(bytes), file.sha256)
        await mkdir(dirname(destination), { recursive: true, mode: 0o700 })
        await writeFile(destination, bytes, { flag: 'wx', mode: 0o600 })
      }
      await execute(
        process.execPath,
        [
          join(
            repository,
            'config/scripts/desktop-distribution/store-publication/seed-supplier-publication.mjs'
          ),
          `--closed-profile=${scratch}`
        ],
        {
          cwd: repository,
          timeout: 180000,
          maxBuffer: 1024 * 1024,
          env: { ...process.env, ORCA_BACKGROUND_LAUNCH: '1' }
        }
      )
      const report = JSON.parse(
        await readFile(join(scratch, 'publication-supplier-seed.json'), 'utf8')
      )
      const pdfBytes = await readFile(
        join(scratch, 'publication-documents.noindex', 'facture-fictive.pdf')
      )
      assert.equal(hash(pdfBytes), report.pdf.sha256)
      const documentDirectory = join(
        runtimeRoot,
        spec.version,
        owner.locale === 'fr-FR' ? 'documents-fr' : 'documents-en'
      )
      await mkdir(documentDirectory, { recursive: true, mode: 0o700 })
      const reviewPdf = join(documentDirectory, 'facture-fictive-f-publication-001.pdf')
      try {
        await writeFile(reviewPdf, pdfBytes, { flag: 'wx', mode: 0o600 })
      } catch (error) {
        if (error.code !== 'EEXIST') {
          throw error
        }
        const info = await lstat(reviewPdf)
        assert(
          info.isFile() &&
            !info.isSymbolicLink() &&
            info.nlink === 1 &&
            (info.mode & 0o777) === 0o600
        )
        assert.equal(hash(await readFile(reviewPdf)), report.pdf.sha256)
      }
      report.offlineCopy = { profilePath: scratch, nonce: temporaryOwner.nonce }
      report.profilePath = owner.profilePath
      report.pdf.path = join(
        owner.profilePath,
        'publication-documents.noindex',
        'facture-fictive.pdf'
      )
      const reportBytes = Buffer.from(JSON.stringify(report))
      const files = [
        ...(await collectCopy(business, 'business')),
        ...(await collectCopy(join(scratch, 'publication-documents.noindex'), 'documents')),
        {
          name: 'supplier-report.json',
          sha256: hash(reportBytes),
          base64: reportBytes.toString('base64')
        }
      ]
      const transfer = await application.evaluate(
        publicationSandboxFiles,
        requestFor(spec, 'install', {
          owner,
          previous: snapshot.files,
          files,
          transferNonce: randomUUID()
        })
      )
      return {
        invoice: report.invoice.number,
        analysisStatus: report.analysisStatus,
        catalogueProgress: report.catalogueProgress,
        reviewPdf: { path: reviewPdf, sha256: report.pdf.sha256, bytes: pdfBytes.length },
        connectionEstablished: false,
        ...transfer
      }
    } finally {
      assert.equal(await realpath(scratch), scratch)
      assert.deepEqual(
        JSON.parse(await readFile(join(scratch, markerName), 'utf8')),
        temporaryOwner
      )
      assert.equal(await realpath(scratchRoot), scratchRoot)
      assert.equal(dirname(scratchRoot), await realpath(runtimeRoot))
      await rm(scratchRoot, { recursive: true, maxRetries: 5, retryDelay: 100 })
    }
  })
}
