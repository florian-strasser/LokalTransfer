import type { RowDataPacket } from 'mysql2'
import { setupDatabase } from '../../../../app/lib/databaseSetup'
import { fail, requireSessionMember } from '../../../utils/auth'
import { blockIfRateLimited, recordFailure, signInLimiter } from '../../../utils/rateLimit'
import { changeRowOf, checkCode, readCode, startChange, twoFactorAvailable } from '../../../utils/twoFactor'

// Switching two-factor sign-in on or off for one's own account, in two calls:
// `{ on }` sends a code to the account's address, and `{ on, code }` with that
// code makes the change. On, because a code that arrives is the proof that codes
// will arrive — nobody locks themselves out with an address that does not work.
// Off, because a session left open somewhere should not be enough to take the
// second step away.
export default defineEventHandler(async (event) => {
  const auth = await requireSessionMember(event)
  if (!auth.ok) return fail(event, auth)

  const body = await readBody(event).catch(() => null)
  const on = body?.on
  const code = body?.code
  if (typeof on !== 'boolean') {
    setResponseStatus(event, 400)
    return { error: 'INVALID_INPUT' }
  }

  const db = setupDatabase()
  const userId = auth.user.id
  const purpose = on ? 'enable' : 'disable'

  if (code === undefined) {
    if (on && !twoFactorAvailable()) {
      setResponseStatus(event, 503)
      return { error: 'TWO_FACTOR_UNAVAILABLE' }
    }
    const [users] = await db.execute<RowDataPacket[]>(
      'SELECT `twoFactor` FROM `user` WHERE `id` = ?',
      [userId]
    )
    // Already the way asked for — from another tab, say.
    if (!!Number(users[0]?.twoFactor) === on) return { data: { own: on } }

    const started = await startChange(db, userId, purpose)
    if (started === 'wait') {
      setResponseStatus(event, 429)
      return { error: 'TWO_FACTOR_WAIT' }
    }
    if (started !== 'sent') {
      setResponseStatus(event, 503)
      return { error: 'TWO_FACTOR_SEND_FAILED' }
    }
    return { data: { sent: true } }
  }

  // A wrong code counts against the same limit as a wrong password.
  if (blockIfRateLimited(event, signInLimiter)) return { error: 'TOO_MANY_REQUESTS' }

  const digits = readCode(code)
  if (!digits) {
    setResponseStatus(event, 400)
    return { error: 'TWO_FACTOR_WRONG_CODE' }
  }
  const checked = await checkCode(db, changeRowOf(userId), [purpose], digits)
  if (checked.result === 'expired') {
    setResponseStatus(event, 400)
    return { error: 'TWO_FACTOR_EXPIRED' }
  }
  if (checked.result === 'wrong') {
    recordFailure(event, signInLimiter)
    setResponseStatus(event, 400)
    return { error: 'TWO_FACTOR_WRONG_CODE', attemptsLeft: checked.attemptsLeft }
  }

  await db.execute(
    'UPDATE `user` SET `twoFactor` = ?, `updatedAt` = CURRENT_TIMESTAMP(3) WHERE `id` = ?',
    [on ? 1 : 0, userId]
  )
  return { data: { own: on } }
})
