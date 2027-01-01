import type { RowDataPacket } from 'mysql2'
import { setupDatabase } from '../../../../app/lib/databaseSetup'
import { createSession } from '../../../utils/auth'
import { blockIfRateLimited, recordFailure, signInLimiter } from '../../../utils/rateLimit'
import { checkCode, endSignIn, readCode, signInRowOf } from '../../../utils/twoFactor'
import { logger } from '../../../utils/logger'

// The second step of signing in: the code from the e-mail, good only in the
// browser the password was typed in (see server/utils/twoFactor.ts). Right, and
// the session starts as sign-in.post.ts would have started it.
export default defineEventHandler(async (event) => {
  // A wrong code counts against the same limit as a wrong password.
  if (blockIfRateLimited(event, signInLimiter)) return { error: 'TOO_MANY_REQUESTS' }

  const body = await readBody(event).catch(() => null)
  const row = signInRowOf(event)
  if (!row) {
    setResponseStatus(event, 400)
    return { error: 'TWO_FACTOR_EXPIRED' }
  }
  const digits = readCode(body?.code)
  if (!digits) {
    setResponseStatus(event, 400)
    return { error: 'TWO_FACTOR_WRONG_CODE' }
  }

  const db = setupDatabase()
  const checked = await checkCode(db, row, ['sign-in'], digits)
  if (checked.result === 'expired') {
    endSignIn(event)
    setResponseStatus(event, 400)
    return { error: 'TWO_FACTOR_EXPIRED' }
  }
  if (checked.result === 'wrong') {
    recordFailure(event, signInLimiter)
    setResponseStatus(event, 400)
    return { error: 'TWO_FACTOR_WRONG_CODE', attemptsLeft: checked.attemptsLeft }
  }
  endSignIn(event)

  // The account may have gone, or been deactivated, in the minutes the code was
  // on its way.
  const [users] = await db.execute<RowDataPacket[]>(
    'SELECT `id`, `name`, `email`, `role`, `type`, `banned` FROM `user` WHERE `id` = ?',
    [checked.userId]
  )
  const user = users[0]
  if (!user || user.type !== 'member') {
    setResponseStatus(event, 400)
    return { error: 'TWO_FACTOR_EXPIRED' }
  }
  if (user.banned) {
    setResponseStatus(event, 403)
    return { error: 'ACCOUNT_DISABLED' }
  }

  const session = await createSession(event, user.id, 'member')
  if (session.error) {
    logger.error('Session creation failed after two-factor sign-in', session.error)
    setResponseStatus(event, 500)
    return { error: 'AUTHENTICATION_FAILED' }
  }

  return {
    data: {
      success: true,
      user: { id: user.id, name: user.name, email: user.email, role: user.role, type: user.type }
    }
  }
})
