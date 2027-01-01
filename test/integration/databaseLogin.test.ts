import { randomBytes } from 'node:crypto'
import type { RowDataPacket } from 'mysql2'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { setupDatabase } from '../../app/lib/databaseSetup'
import { testRuntimeConfig } from '../setup/testConfig'

// MySQL remembers a password once it has been used, and asks for less the next
// time. Every other test here signs in as a user it already knows, so only this
// one sees what an instance sees when its database has just started — which, in
// the Docker image, is every time the container does. As in LokalBoards, where a
// driver update closed this path and nothing but this kind of login noticed.
const USER = `login_${randomBytes(4).toString('hex')}`
const PASSWORD = randomBytes(12).toString('hex')

beforeAll(async () => {
  await setupDatabase().query(
    'CREATE USER ?@\'%\' IDENTIFIED WITH caching_sha2_password BY ?',
    [USER, PASSWORD]
  )
})

afterAll(async () => {
  await setupDatabase().query('DROP USER IF EXISTS ?@\'%\'', [USER])
  vi.stubGlobal('useRuntimeConfig', () => testRuntimeConfig)
})

describe('logging in to the database', () => {
  it('works for a user MySQL has not seen since it started', async () => {
    vi.stubGlobal('useRuntimeConfig', () => ({
      ...testRuntimeConfig,
      mysqlUser: USER,
      mysqlPassword: PASSWORD,
      mysqlDatabase: ''
    }))
    vi.resetModules()
    const fresh = (await import('../../app/lib/databaseSetup')).setupDatabase()
    try {
      const [rows] = await fresh.query<RowDataPacket[]>('SELECT CURRENT_USER() AS `user`')
      expect(rows[0]!.user).toBe(`${USER}@%`)
    } finally {
      await fresh.end()
    }
  })
})
