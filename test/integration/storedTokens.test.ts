import { randomUUID } from 'node:crypto'
import type { RowDataPacket } from 'mysql2'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations, setupDatabase } from '../../app/lib/databaseSetup'
import { hashToken, resolveSessionToken } from '../../server/utils/auth'
import { createTestUser, migrateTestDatabase, resetState } from '../setup/db'

// An instance from before v0.5.0 has its session and link tokens in the clear.
// The upgrade hashes them where they are, so nobody is signed out and a link
// already in somebody's inbox still works.

const MIGRATION = '0010_hash_session_and_link_tokens'
const db = () => setupDatabase()

/** Run the migration again, as on an instance that has not had it. */
async function upgrade() {
  await db().execute('DELETE FROM `_migrations` WHERE `id` = ?', [MIGRATION])
  await runMigrations()
}

async function stored() {
  const [sessions] = await db().execute<RowDataPacket[]>('SELECT `token` FROM `session`')
  const [links] = await db().execute<RowDataPacket[]>('SELECT `purpose`, `value` FROM `verification` ORDER BY `purpose`')
  return { sessions: sessions.map(row => row.token), links: links.map(row => [row.purpose, row.value]) }
}

beforeAll(async () => {
  await migrateTestDatabase()
})

beforeEach(async () => {
  await resetState()
})

describe('upgrading an instance with tokens in the clear', () => {
  it('keeps sessions and links working, and hashes them once', async () => {
    const user = await createTestUser()
    const [session, reset, magic] = [randomUUID(), randomUUID(), randomUUID()]
    await db().execute(
      'INSERT INTO `session` (`id`, `expiresAt`, `token`, `userId`) VALUES (?, DATE_ADD(NOW(), INTERVAL 1 DAY), ?, ?)',
      [randomUUID(), session, user.id]
    )
    for (const [purpose, token] of [['password_reset', reset], ['magic_link', magic]] as const) {
      await db().execute(
        'INSERT INTO `verification` (`id`, `identifier`, `value`, `purpose`, `expiresAt`) VALUES (?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL 1 HOUR))',
        [randomUUID(), user.email, token, purpose]
      )
    }
    // Not hashed yet, so not found.
    expect((await resolveSessionToken(session)).status).toBe('invalid')

    await upgrade()

    const hashed = {
      sessions: [hashToken(session)],
      links: [['password_reset', hashToken(reset)], ['magic_link', hashToken(magic)]]
    }
    expect(await stored()).toEqual(hashed)
    expect(await resolveSessionToken(session)).toMatchObject({ status: 'ok', user: { id: user.id } })

    await upgrade()
    expect(await stored()).toEqual(hashed)
  })
})
