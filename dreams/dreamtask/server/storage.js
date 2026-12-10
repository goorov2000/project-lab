import { mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { seed } from './seed.js'

export function transaction(db, run) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = run()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function openDatabase(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path, { timeout: 5000 })
  try {
    db.exec('PRAGMA journal_mode = WAL')
    transaction(db, () => {
      const currentVersion = db.prepare('PRAGMA user_version').get().user_version
      if (currentVersion === 0) {
        db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'))
        seed(db)
        db.exec('PRAGMA user_version = 1')
      }
      if (currentVersion < 2) {
        db.exec(readFileSync(new URL('./comment-actions.sql', import.meta.url), 'utf8'))
        db.exec('PRAGMA user_version = 2')
      }
    })
    return db
  } catch (error) {
    db.close()
    throw error
  }
}
