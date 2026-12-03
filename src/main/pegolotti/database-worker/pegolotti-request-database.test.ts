import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import Database from '../../sqlite/sync-database'
import { withPegolottiDatabaseRequest } from './pegolotti-database-request'
import { withPegolottiRequestDatabase } from './pegolotti-request-database'

it('keeps a committed business transaction while discarding its later rolled-back sibling', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-request-transactions-'))
  const file = join(root, 'records.sqlite3')
  try {
    withPegolottiDatabaseRequest({ assertCurrent: () => {}, assertCommit: () => {} }, () =>
      withPegolottiRequestDatabase(file, {}, (db) => {
        db.exec('CREATE TABLE records (label TEXT NOT NULL)')
        try {
          db.exec('BEGIN IMMEDIATE')
          db.prepare('INSERT INTO records VALUES (?)').run('kept')
          db.exec('COMMIT')
        } finally {
          if (db.isTransaction) {
            db.exec('ROLLBACK')
          }
        }
        db.exec('BEGIN')
        db.prepare('INSERT INTO records VALUES (?)').run('discarded')
        db.exec('ROLLBACK')
        db.exec('SAVEPOINT business_projection')
        db.prepare('INSERT INTO records VALUES (?)').run('discarded projection')
        db.exec('ROLLBACK TO business_projection; RELEASE business_projection')
      })
    )
    const db = new Database(file, { readonly: true })
    try {
      expect(db.prepare('SELECT label FROM records').all()).toEqual([{ label: 'kept' }])
    } finally {
      db.close()
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
