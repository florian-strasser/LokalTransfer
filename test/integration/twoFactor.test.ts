import type { RowDataPacket } from 'mysql2'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { setupDatabase } from '../../app/lib/databaseSetup'
import { createTestUser, migrateTestDatabase, resetState, type TestUser } from '../setup/db'

// The code rules against the real test database, as LokalBoards tests them: a
// code works once, five tries and no more (also when they arrive together), a
// new code every thirty seconds, ten minutes and gone. The mails are caught here
// instead of sent.

const mail = vi.hoisted(() => ({ sent: [] as { to: string, html: string }[], works: true }))

vi.mock('../../app/lib/sendEmail', () => ({
  sendEmail: vi.fn(async (options: { to: string, html: string }) => {
    if (!mail.works) throw new Error('SMTP down')
    mail.sent.push(options)
    return { messageId: 'test' }
  })
}))

const {
  changeRowOf,
  checkCode,
  MAX_ATTEMPTS,
  resendCode,
  startChange
} = await import('../../server/utils/twoFactor')

const db = () => setupDatabase()
const lastCode = () => mail.sent.at(-1)?.html.match(/>(\d{6})<\/td>/)?.[1] ?? ''
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0')
const ageCode = (row: string) =>
  db().execute('UPDATE `two_factor_codes` SET `sentAt` = NOW() - INTERVAL 31 SECOND WHERE `id` = ?', [row])

let user: TestUser

beforeAll(async () => {
  await migrateTestDatabase()
})

beforeEach(async () => {
  await resetState()
  mail.sent.length = 0
  mail.works = true
  user = await createTestUser()
})

describe('two-factor codes', () => {
  it('sends a code to the account\'s address that works once, for its purpose only', async () => {
    expect(await startChange(db(), user.id, 'enable')).toBe('sent')
    expect(mail.sent).toHaveLength(1)
    expect(mail.sent[0]!.to).toBe(user.email)
    const code = lastCode()
    expect(code).toMatch(/^\d{6}$/)

    // A code for switching on does not switch off.
    expect((await checkCode(db(), changeRowOf(user.id), ['disable'], code)).result).toBe('expired')
  })

  it('is spent by the first right answer', async () => {
    await startChange(db(), user.id, 'enable')
    const code = lastCode()
    const row = changeRowOf(user.id)
    expect(await checkCode(db(), row, ['enable'], code)).toMatchObject({ result: 'ok', userId: user.id, purpose: 'enable' })
    expect((await checkCode(db(), row, ['enable'], code)).result).toBe('expired')
  })

  it('allows five tries, and after the fifth not even the right code', async () => {
    await startChange(db(), user.id, 'disable')
    const code = lastCode()
    const row = changeRowOf(user.id)
    for (let left = MAX_ATTEMPTS - 1; left > 0; left--) {
      expect(await checkCode(db(), row, ['disable'], wrong(code))).toEqual({ result: 'wrong', attemptsLeft: left })
    }
    expect((await checkCode(db(), row, ['disable'], wrong(code))).result).toBe('expired')
    expect((await checkCode(db(), row, ['disable'], code)).result).toBe('expired')
  })

  it('counts tries sent together, so twenty at once are still five', async () => {
    await startChange(db(), user.id, 'enable')
    const code = lastCode()
    const row = changeRowOf(user.id)
    const guesses = Array.from({ length: 20 }, (_, i) => String((Number(code) + i + 1) % 1_000_000).padStart(6, '0'))
    const results = await Promise.all(guesses.map(guess => checkCode(db(), row, ['enable'], guess)))
    expect(results.filter(r => r.result === 'wrong').length).toBeLessThanOrEqual(MAX_ATTEMPTS - 1)
    expect((await checkCode(db(), row, ['enable'], code)).result).toBe('expired')
  })

  it('sends a new code no sooner than thirty seconds after the last, replacing it', async () => {
    await startChange(db(), user.id, 'enable')
    const first = lastCode()
    const row = changeRowOf(user.id)
    expect(await resendCode(db(), row)).toBe('wait')
    expect(await startChange(db(), user.id, 'enable')).toBe('wait')

    await ageCode(row)
    expect(await resendCode(db(), row)).toBe('sent')
    const second = lastCode()
    expect(mail.sent).toHaveLength(2)
    if (second !== first) {
      expect((await checkCode(db(), row, ['enable'], first)).result).toBe('wrong')
    }
    expect((await checkCode(db(), row, ['enable'], second)).result).toBe('ok')
  })

  // Hashing a code takes a tenth of a second, and a double click falls into it.
  it('sends one code for two clicks, and the one that was sent works', async () => {
    for (const gap of [0, 20, 60]) {
      await db().execute('DELETE FROM `two_factor_codes`')
      mail.sent.length = 0
      const first = startChange(db(), user.id, 'enable')
      await new Promise(resolve => setTimeout(resolve, gap))
      const second = startChange(db(), user.id, 'enable')
      expect((await Promise.all([first, second])).sort()).toEqual(['sent', 'wait'])
      expect(mail.sent).toHaveLength(1)
      expect((await checkCode(db(), changeRowOf(user.id), ['enable'], lastCode())).result).toBe('ok')
    }
  })

  it('stops sending after five codes', async () => {
    await startChange(db(), user.id, 'enable')
    const row = changeRowOf(user.id)
    for (let i = 0; i < 4; i++) {
      await ageCode(row)
      expect(await resendCode(db(), row)).toBe('sent')
    }
    await ageCode(row)
    expect(await resendCode(db(), row)).toBe('limit')
  })

  it('forgets a code after ten minutes', async () => {
    await startChange(db(), user.id, 'enable')
    const code = lastCode()
    const row = changeRowOf(user.id)
    await db().execute('UPDATE `two_factor_codes` SET `expiresAt` = NOW() - INTERVAL 1 SECOND WHERE `id` = ?', [row])
    expect((await checkCode(db(), row, ['enable'], code)).result).toBe('expired')
    expect(await resendCode(db(), row)).toBe('expired')
  })

  it('keeps nothing waiting when the mail cannot go out', async () => {
    mail.works = false
    expect(await startChange(db(), user.id, 'enable')).toBe('failed')
    const [rows] = await db().execute<RowDataPacket[]>('SELECT COUNT(*) AS c FROM `two_factor_codes`')
    expect(Number(rows[0]!.c)).toBe(0)
  })

  it('stores the code\'s hash, not the code', async () => {
    await startChange(db(), user.id, 'enable')
    const code = lastCode()
    const [rows] = await db().execute<RowDataPacket[]>('SELECT `codeHash` FROM `two_factor_codes`')
    expect(rows[0]!.codeHash).toMatch(/^[0-9a-f]{64}$/)
    expect(rows[0]!.codeHash).not.toContain(code)
  })
})
