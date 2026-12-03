export function publicationSandboxFiles({ app }, request) {
  const fs = process.getBuiltinModule('fs')
  const path = process.getBuiltinModule('path')
  const crypto = process.getBuiltinModule('crypto')
  const require = (condition, message) => {
    if (!condition) {
      throw new Error(message)
    }
  }
  const root = request.root
  const markerName = '.pegolotti-publication-owner.json'
  const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex')
  const absent = (file) => {
    try {
      fs.lstatSync(file)
      return false
    } catch (error) {
      if (error.code === 'ENOENT') {
        return true
      }
      throw error
    }
  }
  const ordinary = (file) => {
    const info = fs.lstatSync(file)
    require(info.isFile() && !info.isSymbolicLink() && info.nlink === 1, 'Unowned transfer file')
    return info
  }
  const directory = (file) => {
    const info = fs.lstatSync(file)
    require(info.isDirectory() &&
      !info.isSymbolicLink() &&
      fs.realpathSync(file) === file, 'Unowned transfer directory')
  }
  directory(root)
  const validOwner = (owner) => {
    require(owner.kind === 'pegolotti-store-publication' &&
      owner.fictitiousData === true &&
      /^[a-f0-9-]{36}$/.test(owner.nonce) &&
      owner.sourceCommit === request.sourceCommit &&
      owner.channel === 'mac-app-store' &&
      path.dirname(owner.profilePath) === root, 'Publication ownership mismatch')
    directory(owner.profilePath)
    const marker = path.join(owner.profilePath, markerName)
    ordinary(marker)
    const actual = JSON.parse(fs.readFileSync(marker, 'utf8'))
    require(JSON.stringify(actual) === JSON.stringify(owner), 'Publication nonce or marker changed')
    return owner
  }
  if (request.operation === 'claim-bootstrap') {
    const owner = request.owner
    require(owner.role === 'transport-bootstrap' &&
      owner.profilePath === path.join(root, `.bootstrap-${owner.nonce}.noindex`) &&
      fs.realpathSync(app.getPath('userData')) ===
        owner.profilePath, 'Unexpected bootstrap profile')
    fs.writeFileSync(path.join(owner.profilePath, markerName), `${JSON.stringify(owner)}\n`, {
      flag: 'wx',
      mode: 0o600
    })
    return validOwner(owner)
  }
  if (request.operation === 'own') {
    require(['fr-FR', 'en-US'].includes(request.locale), 'Unknown publication locale')
    const profilePath = path.join(root, `${request.locale}.noindex`)
    if (request.captureOwned) {
      const owner = JSON.parse(fs.readFileSync(path.join(profilePath, markerName), 'utf8'))
      require(owner.profilePath === profilePath && owner.locale === request.locale, 'Wrong locale')
      return validOwner(owner)
    }
    fs.mkdirSync(profilePath, { mode: 0o700 })
    const owner = {
      kind: 'pegolotti-store-publication',
      nonce: request.nonce,
      sourceCommit: request.sourceCommit,
      channel: 'mac-app-store',
      locale: request.locale,
      profilePath,
      fictitiousData: true
    }
    fs.writeFileSync(path.join(profilePath, markerName), `${JSON.stringify(owner)}\n`, {
      flag: 'wx',
      mode: 0o600
    })
    return validOwner(owner)
  }
  const owner = validOwner(request.owner)
  if (request.operation === 'read-seed' || request.operation === 'write-seed') {
    require(fs.realpathSync(app.getPath('userData')) === owner.profilePath, 'Inactive seed profile')
    const file = path.join(owner.profilePath, 'publication-seed.json')
    if (request.operation === 'write-seed') {
      fs.writeFileSync(file, JSON.stringify(request.seed), { flag: 'wx', mode: 0o600 })
      return null
    }
    ordinary(file)
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  }
  require(fs.realpathSync(app.getPath('userData')) !== owner.profilePath &&
    absent(
      path.join(owner.profilePath, 'SingletonLock')
    ), 'Close the target profile before transferring its database')
  if (request.operation === 'remove-owned') {
    fs.rmSync(owner.profilePath, { recursive: true })
    return { removed: true, nonce: owner.nonce }
  }
  const seedPath = path.join(owner.profilePath, 'publication-seed.json')
  ordinary(seedPath)
  const seed = JSON.parse(fs.readFileSync(seedPath, 'utf8'))
  require(/^[a-zA-Z0-9_-]+$/.test(seed.profileId), 'Invalid fictional profile ID')
  const business = path.join(owner.profilePath, 'profiles', seed.profileId, 'pegolotti-ade')
  directory(path.dirname(path.dirname(business)))
  directory(path.dirname(business))
  directory(business)
  const collect = (base, prefix) => {
    const files = []
    let total = 0
    const walk = (current, relative) => {
      directory(current)
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const file = path.join(current, entry.name)
        const name = relative ? `${relative}/${entry.name}` : entry.name
        if (entry.isDirectory()) {
          walk(file, name)
        } else {
          const before = ordinary(file)
          total += before.size
          require(files.length < 1000 && total <= 64 * 1024 * 1024, 'Transfer is too large')
          const bytes = fs.readFileSync(file)
          const after = ordinary(file)
          require(before.ino === after.ino &&
            before.size === after.size &&
            before.mtimeMs === after.mtimeMs, 'Closed profile changed during transfer')
          files.push({
            name: `${prefix}/${name}`,
            sha256: hash(bytes),
            base64: bytes.toString('base64')
          })
        }
      }
    }
    walk(base, '')
    return files.sort((left, right) => left.name.localeCompare(right.name))
  }
  if (request.operation === 'snapshot') {
    return { seed, files: collect(business, 'business') }
  }
  require(request.operation === 'install', 'Unknown sandbox transfer operation')
  const inventory = (files) => files.map(({ name, sha256 }) => ({ name, sha256 }))
  require(JSON.stringify(inventory(collect(business, 'business'))) ===
    JSON.stringify(
      inventory(request.previous)
    ), 'The target business data changed while its copy was seeded')
  const stage = path.join(owner.profilePath, `.supplier-transfer-${request.transferNonce}.noindex`)
  const previous = path.join(
    path.dirname(business),
    `.publication-previous-${request.transferNonce}`
  )
  require(/^[a-f0-9-]{36}$/.test(request.transferNonce), 'Invalid transfer nonce')
  require(!fs.existsSync(previous), 'A previous supplier transfer needs review')
  fs.mkdirSync(stage, { mode: 0o700 })
  let total = 0
  const names = new Set()
  for (const file of request.files) {
    require(/^(?:business\/|documents\/|supplier-report\.json$)/.test(file.name) &&
      !file.name.includes('\\') &&
      file.name.split('/').every((part) => part && part !== '.' && part !== '..') &&
      !names.has(file.name), 'Unsafe or duplicate transfer member')
    names.add(file.name)
    const bytes = Buffer.from(file.base64, 'base64')
    total += bytes.length
    require(names.size <= 1000 && total <= 64 * 1024 * 1024, 'Transfer is too large')
    require(hash(bytes) === file.sha256, 'Transfer bytes differ from their digest')
    const destination = path.join(stage, file.name)
    fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 })
    fs.writeFileSync(destination, bytes, { flag: 'wx', mode: 0o600 })
  }
  const documents = path.join(owner.profilePath, 'publication-documents.noindex')
  const report = path.join(owner.profilePath, 'publication-supplier-seed.json')
  require(!fs.existsSync(documents) && !fs.existsSync(report), 'Supplier seed already exists')
  directory(path.join(stage, 'business'))
  directory(path.join(stage, 'documents'))
  ordinary(path.join(stage, 'supplier-report.json'))
  fs.renameSync(business, previous)
  let promoted = false
  let documentsPromoted = false
  let reportPromoted = false
  try {
    fs.renameSync(path.join(stage, 'business'), business)
    promoted = true
    fs.renameSync(path.join(stage, 'documents'), documents)
    documentsPromoted = true
    fs.renameSync(path.join(stage, 'supplier-report.json'), report)
    reportPromoted = true
    require(JSON.stringify(inventory(collect(business, 'business'))) ===
      JSON.stringify(
        inventory(request.files.filter((file) => file.name.startsWith('business/')))
      ), 'Installed supplier business inventory differs')
    require(JSON.stringify(inventory(collect(documents, 'documents'))) ===
      JSON.stringify(
        inventory(request.files.filter((file) => file.name.startsWith('documents/')))
      ) &&
      hash(fs.readFileSync(report)) ===
        request.files.find((file) => file.name === 'supplier-report.json')
          .sha256, 'Installed supplier documents or receipt differ')
  } catch (error) {
    if (reportPromoted) {
      fs.renameSync(report, path.join(stage, 'supplier-report.json'))
    }
    if (documentsPromoted) {
      fs.renameSync(documents, path.join(stage, 'documents'))
    }
    if (promoted) {
      fs.renameSync(business, path.join(stage, 'business'))
    }
    fs.renameSync(previous, business)
    throw error
  }
  validOwner(owner)
  fs.rmSync(previous, { recursive: true })
  fs.rmSync(stage, { recursive: true })
  return { files: request.files.length, bytes: total, targetClosedDuringTransfer: true }
}

export function scheduleBootstrapCleanup({ app }, owner) {
  const { spawn } = process.getBuiltinModule('child_process')
  const path = process.getBuiltinModule('path')
  const markerName = '.pegolotti-publication-owner.json'
  const script = `
    const fs = require('node:fs');
    const path = require('node:path');
    const [json, parent] = process.argv.slice(1);
    const owner = JSON.parse(json);
    const finish = (removed) => process.stdout.write('PUBLICATION_BOOTSTRAP_CLEANUP:' + JSON.stringify({nonce: owner.nonce, removed}) + '\\n');
    process.stdin.resume();
    process.stdin.once('end', async () => {
      try {
        const deadline = Date.now() + 15000;
        for (;;) {
          let exited = false;
          try { process.kill(Number(parent), 0); } catch (error) { if (error.code === 'ESRCH') exited = true; else throw error; }
          if (exited) break;
          if (Date.now() >= deadline) throw Error('Bootstrap still running');
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        const info = fs.lstatSync(owner.profilePath);
        const marker = path.join(owner.profilePath, '${markerName}');
        const markerInfo = fs.lstatSync(marker);
        if (!info.isDirectory() || info.isSymbolicLink() || fs.realpathSync(owner.profilePath) !== owner.profilePath || !markerInfo.isFile() || markerInfo.isSymbolicLink() || markerInfo.nlink !== 1 || JSON.stringify(JSON.parse(fs.readFileSync(marker, 'utf8'))) !== JSON.stringify(owner) || owner.kind !== 'pegolotti-store-publication' || owner.role !== 'transport-bootstrap' || owner.fictitiousData !== true || path.basename(owner.profilePath) !== '.bootstrap-' + owner.nonce + '.noindex') throw Error('Bootstrap ownership changed');
        fs.rmSync(owner.profilePath, {recursive: true});
        finish(true);
      } catch { finish(false); process.exitCode = 1; }
    });
    setTimeout(() => {finish(false); process.exit(1)}, 20000).unref();
  `
  const child = spawn(
    path.join(process.resourcesPath, 'node-runtime/bin/node'),
    ['-e', script, JSON.stringify(owner), String(process.pid)],
    { stdio: ['pipe', 'inherit', 'inherit'], env: { ...process.env, ORCA_BACKGROUND_LAUNCH: '1' } }
  )
  app.once('will-quit', () => child.stdin.end())
  child.unref()
}
