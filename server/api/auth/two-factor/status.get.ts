import type { RowDataPacket } from 'mysql2'
import { setupDatabase } from '../../../../app/lib/databaseSetup'
import { fail, requireSessionMember } from '../../../utils/auth'
import { hasLocalPassword, twoFactorAvailable, twoFactorStateOf } from '../../../utils/twoFactor'

// What the account page shows about two-factor sign-in for the member signed
// in: whether it asks for a code, who decided that, and whether it can be
// changed here at all.
export default defineEventHandler(async (event) => {
  const auth = await requireSessionMember(event)
  if (!auth.ok) return fail(event, auth)

  const db = setupDatabase()
  const [users] = await db.execute<RowDataPacket[]>(
    'SELECT `email`, `twoFactor`, `twoFactorRequired` FROM `user` WHERE `id` = ?',
    [auth.user.id]
  )
  if (!users[0]) {
    setResponseStatus(event, 401)
    return { error: 'UNAUTHORIZED' }
  }

  return {
    data: {
      ...twoFactorStateOf(users[0]),
      email: users[0].email,
      // Without a mail server no code can be sent, so it cannot be switched on.
      available: twoFactorAvailable(),
      // An account that signs in through single sign-on only has no password to
      // put a second step behind; its identity provider decides.
      hasPassword: await hasLocalPassword(db, auth.user.id)
    }
  }
})
