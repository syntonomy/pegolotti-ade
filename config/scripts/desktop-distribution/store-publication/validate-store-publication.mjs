import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { access, readFile, mkdir, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'

const repository = fileURLToPath(new URL('../../../../', import.meta.url))
const publication = resolve(repository, 'resources/pegolotti/store-publication')
const errors = []
const blockers = []
const selected = new Set(['apple', 'microsoft'])
const locales = ['fr-FR']
let releaseMode = false
let overlayPath
let reportPath

function argumentValue(argument, name) {
  return argument.startsWith(`${name}=`) ? argument.slice(name.length + 1) : undefined
}

for (const argument of process.argv.slice(2)) {
  if (argument === '--release') {
    releaseMode = true
  } else if (argument === '--help') {
    console.log(
      'node config/scripts/desktop-distribution/store-publication/validate-store-publication.mjs [--release] [--channel=apple|microsoft|all] [--locales=fr-FR,en-US] [--private-overlay=/private/path.json] [--report=.build/report.json]'
    )
    process.exit(0)
  } else if (argumentValue(argument, '--channel') !== undefined) {
    const value = argumentValue(argument, '--channel')
    if (!['apple', 'microsoft', 'all'].includes(value)) {
      errors.push('argument.channel')
    } else {
      selected.clear()
      for (const channel of value === 'all' ? ['apple', 'microsoft'] : [value]) {
        selected.add(channel)
      }
    }
  } else if (argumentValue(argument, '--locales') !== undefined) {
    const value = argumentValue(argument, '--locales').split(',')
    if (!value.length || value.some((locale) => !['fr-FR', 'en-US'].includes(locale))) {
      errors.push('argument.locales')
    } else {
      locales.splice(0, locales.length, ...new Set(value))
    }
  } else if (argumentValue(argument, '--private-overlay') !== undefined) {
    overlayPath = argumentValue(argument, '--private-overlay')
  } else if (argumentValue(argument, '--report') !== undefined) {
    reportPath = argumentValue(argument, '--report')
  } else {
    errors.push('argument.unknown')
  }
}

async function json(path) {
  return JSON.parse(await readFile(path, 'utf8'))
}

function check(condition, label) {
  if (!condition) {
    errors.push(label)
  }
}

function pending(condition, label) {
  if (!condition) {
    blockers.push(label)
  }
}

function filled(value) {
  if (value === null || value === undefined) {
    return false
  }
  if (typeof value === 'string') {
    return value.trim().length > 0
  }
  if (Array.isArray(value)) {
    return value.length > 0
  }
  if (typeof value === 'object') {
    return Object.keys(value).length > 0
  }
  return true
}

function privatePath(path) {
  const target = resolve(repository, path)
  const local = relative(repository, target)
  const outside = local.startsWith(`..${sep}`) || local === '..' || isAbsolute(local)
  if (!outside && !local.startsWith(`.build${sep}`)) {
    throw new Error('private-path-required')
  }
  return target
}

async function exists(path) {
  if (typeof path !== 'string' || !path.trim()) {
    return false
  }
  try {
    await access(resolve(repository, path))
    return true
  } catch {
    return false
  }
}

async function sha256(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(resolve(repository, path))) {
    hash.update(chunk)
  }
  return hash.digest('hex')
}

function textLimit(value, limit, label, bytes = false) {
  check(typeof value === 'string' && value.trim().length > 0, `${label}.text`)
  if (typeof value === 'string') {
    check(
      (bytes ? Buffer.byteLength(value, 'utf8') : [...value].length) <= limit,
      `${label}.length`
    )
  }
}

function pngInfo(bytes) {
  const png = PNG.sync.read(bytes, { checkCRC: true })
  let opaque = true
  for (let offset = 3; offset < png.data.length; offset += 4) {
    if (png.data[offset] !== 255) {
      opaque = false
      break
    }
  }
  return { width: png.width, height: png.height, opaque, colorType: png.colorType }
}

async function main() {
  const [manifest, requirements, screenshots, privacy, packageJson] = await Promise.all([
    json(resolve(publication, 'publication-manifest.json')),
    json(resolve(publication, 'requirements.json')),
    json(resolve(publication, 'screenshots.json')),
    json(resolve(publication, 'privacy-data-map.json')),
    json(resolve(repository, 'package.json'))
  ])
  const overlay = overlayPath ? await json(privatePath(overlayPath)) : {}
  if (overlayPath) {
    check(overlay.schemaVersion === 1, 'private-overlay.schema')
  }
  check(manifest.schemaVersion === 1 && requirements.schemaVersion === 1, 'publication.schema')
  check(screenshots.schemaVersion === 1 && privacy.schemaVersion === 1, 'assets.schema')
  for (const field of [...manifest.requiredFields, ...(manifest.optionalFields ?? [])]) {
    check(field.value === null, `public-field.${field.id}.must-stay-null`)
  }
  for (const path of manifest.claimsSourceFiles) {
    check(await exists(path), 'claims.source-path')
  }
  for (const flow of privacy.flows) {
    for (const path of flow.sources) {
      check(await exists(path), `privacy.${flow.id}.source-path`)
    }
    for (const value of Object.values(flow.declarationDecision)) {
      check(value === null, `privacy.${flow.id}.private-decision`)
    }
  }
  const release = { ...manifest.release, ...overlay.release }
  pending(release.version === packageJson.version, 'release.version')
  pending(/^[a-f0-9]{40}$/.test(release.sourceCommit ?? ''), 'release.sourceCommit')
  pending(
    release.metadataReviewedForSourceCommit === release.sourceCommit &&
      filled(release.sourceCommit),
    'release.metadataReview'
  )
  pending(
    overlay.privacyReview?.complete === true && (await exists(overlay.privacyReview?.evidence)),
    'privacy.completedReview'
  )
  const evidence = { listingFiles: 0, screenshotFiles: 0, packageFiles: 0 }
  for (const channel of selected) {
    const limits = requirements[channel].limits
    for (const locale of locales) {
      const listing = await json(resolve(publication, channel, `${locale}.json`))
      evidence.listingFiles++
      check(listing.locale === locale, `${channel}.${locale}.locale`)
      textLimit(
        listing.description,
        limits.descriptionCharacters,
        `${channel}.${locale}.description`
      )
      check(listing.supportUrl === manifest.publicLinks.support, `${channel}.${locale}.supportUrl`)
      check(
        listing.privacyPolicyUrl === manifest.publicLinks.privacy,
        `${channel}.${locale}.privacyUrl`
      )
      if (manifest[channel].submissionKind === 'initial') {
        check(listing.whatsNew === null, `${channel}.${locale}.initialWhatsNew`)
      } else if (manifest[channel].submissionKind === 'update') {
        textLimit(listing.whatsNew, limits.whatsNewCharacters, `${channel}.${locale}.whatsNew`)
      } else {
        check(false, `${channel}.submissionKind`)
      }
      textLimit(
        listing.futureUpdateNotesDraft,
        limits.whatsNewCharacters,
        `${channel}.${locale}.futureNotes`
      )
      if (channel === 'apple') {
        textLimit(listing.name, limits.nameCharacters, `${channel}.${locale}.name`)
        textLimit(listing.subtitle, limits.subtitleCharacters, `${channel}.${locale}.subtitle`)
        textLimit(
          listing.promotionalText,
          limits.promotionalTextCharacters,
          `${channel}.${locale}.promotion`
        )
        textLimit(listing.keywords, limits.keywordsUtf8Bytes, `${channel}.${locale}.keywords`, true)
        textLimit(
          listing.reviewNotes,
          limits.reviewNotesUtf8Bytes,
          `${channel}.${locale}.reviewNotes`,
          true
        )
      } else {
        textLimit(
          listing.shortDescription,
          limits.shortDescriptionCharacters,
          `${channel}.${locale}.shortDescription`
        )
        check(
          listing.productFeatures.length <= limits.productFeatures,
          `${channel}.${locale}.featureCount`
        )
        for (const feature of listing.productFeatures) {
          textLimit(feature, limits.productFeatureCharacters, `${channel}.${locale}.feature`)
        }
        check(listing.keywords.length <= limits.keywords, `${channel}.${locale}.keywordCount`)
        for (const term of listing.keywords) {
          textLimit(term, limits.keywordCharacters, `${channel}.${locale}.keyword`)
        }
        check(
          listing.keywords.flatMap((term) => term.trim().split(/\s+/)).length <=
            limits.keywordWordsTotal,
          `${channel}.${locale}.keywordWords`
        )
        check(listing.liveGenerativeAi === true, `${channel}.${locale}.aiDisclosure`)
      }
    }
    for (const field of manifest.requiredFields.filter((item) => item.channels.includes(channel))) {
      pending(filled(overlay.fieldValues?.[field.id]), `${channel}.field.${field.id}`)
    }
    for (const qualification of manifest.qualification.filter((item) =>
      item.channels.includes(channel)
    )) {
      const result = overlay.qualification?.[channel]?.[qualification.id]
      pending(
        result?.status === 'passed' && (await exists(result?.evidence)),
        `${channel}.qualification.${qualification.id}`
      )
    }
    const pkg = overlay.packages?.[channel]
    const packageExists = await exists(pkg?.path)
    pending(packageExists, `${channel}.package`)
    if (packageExists) {
      check(
        pkg.path.toLowerCase().endsWith(channel === 'apple' ? '.pkg' : '.appx'),
        `${channel}.package.format`
      )
      check(
        pkg.channel === manifest[channel].channel &&
          pkg.version === release.version &&
          pkg.sourceCommit === release.sourceCommit,
        `${channel}.package.provenance`
      )
      check(
        /^[a-f0-9]{64}$/.test(pkg.sha256 ?? '') && (await sha256(pkg.path)) === pkg.sha256,
        `${channel}.package.hash`
      )
      check(filled(pkg.architecture), `${channel}.package.architecture`)
      evidence.packageFiles++
    }
    const platform = channel === 'apple' ? 'macos' : 'windows'
    for (const locale of locales) {
      const set = screenshots.captureSets.find((item) => item.id === `${platform}/${locale}`)
      const assets = overlay.screenshots?.[set.id] ?? set.assets
      const spec = requirements[channel].screenshots
      pending(assets.length >= spec.minimum, `${channel}.${locale}.screenshots.minimum`)
      check(assets.length <= spec.maximum, `${channel}.${locale}.screenshots.maximum`)
      const scenes = new Set()
      for (const asset of assets) {
        const scene = screenshots.scenes.find((item) => item.id === asset.sceneId)
        const label = `${channel}.${locale}.screenshot.${scene?.id ?? 'invalid-scene'}`
        check(!!scene && !scenes.has(asset.sceneId), `${label}.scene`)
        scenes.add(asset.sceneId)
        if (scene) {
          textLimit(
            scene.caption[locale],
            channel === 'microsoft' ? spec.captionCharacters : 200,
            `${label}.caption`
          )
          check(filled(scene.accessibleDescription[locale]), `${label}.accessibleDescription`)
        }
        check(
          asset.channel === set.channel &&
            asset.locale === locale &&
            asset.os === (platform === 'macos' ? 'macOS' : 'Windows'),
          `${label}.platform`
        )
        check(
          asset.version === release.version && asset.sourceCommit === release.sourceCommit,
          `${label}.provenance`
        )
        check(
          asset.reviewed === true &&
            asset.fictitiousData === true &&
            asset.captureMode === 'hidden-electron-cdp',
          `${label}.review`
        )
        const present = await exists(asset.path)
        check(present, `${label}.file`)
        if (!present) {
          continue
        }
        try {
          const bytes = await readFile(resolve(repository, asset.path))
          const info = pngInfo(bytes)
          check(asset.path.toLowerCase().endsWith('.png'), `${label}.png`)
          check(info.opaque, `${label}.opaque`)
          check(createHash('sha256').update(bytes).digest('hex') === asset.sha256, `${label}.hash`)
          if (channel === 'apple') {
            check(info.colorType === 2, `${label}.rgbWithoutAlpha`)
            check(
              spec.dimensions.some(([w, h]) => info.width === w && info.height === h),
              `${label}.dimensions`
            )
          } else {
            check(
              info.width >= spec.minimumWidth &&
                info.height >= spec.minimumHeight &&
                bytes.length <= spec.maximumBytes,
              `${label}.dimensionsOrSize`
            )
          }
          evidence.screenshotFiles++
        } catch {
          errors.push(`${label}.invalidPng`)
        }
      }
      if (releaseMode) {
        for (const scene of screenshots.scenes.filter((item) => item.requiredForEditorialSet)) {
          pending(scenes.has(scene.id), `${channel}.${locale}.editorialSet.${scene.id}`)
        }
      }
    }
  }
  const uniqueErrors = [...new Set(errors)]
  const uniqueBlockers = [...new Set(blockers)]
  const report = {
    schemaVersion: 1,
    checkedAt: new Date().toISOString(),
    mode: releaseMode ? 'release' : 'draft',
    channels: [...selected],
    locales,
    candidateVersion: packageJson.version,
    privateOverlayLoaded: !!overlayPath,
    validFiles: uniqueErrors.length === 0,
    readyForSubmission: uniqueErrors.length === 0 && uniqueBlockers.length === 0,
    evidence,
    errors: uniqueErrors,
    blockers: uniqueBlockers,
    limitation:
      'Checks file integrity and recorded evidence. Does not certify publisher declarations, accounts, provider terms, screenshots or Store acceptance.'
  }
  if (reportPath) {
    const path = privatePath(reportPath)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
  }
  console.log(JSON.stringify(report, null, 2))
  if (uniqueErrors.length || (releaseMode && uniqueBlockers.length)) {
    process.exitCode = 1
  }
}

try {
  await main()
} catch {
  console.error(
    'Publication validation failed: invalid arguments, inaccessible files or malformed JSON. Private values are not logged.'
  )
  process.exitCode = 1
}
