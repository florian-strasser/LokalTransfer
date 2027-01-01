import { setupDatabase } from '../../../../app/lib/databaseSetup'
import { resendCode, signInRowOf } from '../../../utils/twoFactor'

// A new code for the sign-in this browser is in the middle of, replacing the one
// before. Every thirty seconds at most, five in all (see twoFactor.ts).
export default defineEventHandler(async (event) => {
  const row = signInRowOf(event)
  if (!row) {
    setResponseStatus(event, 400)
    return { error: 'TWO_FACTOR_EXPIRED' }
  }
  const sent = await resendCode(setupDatabase(), row)
  const failures = {
    expired: [400, 'TWO_FACTOR_EXPIRED'],
    wait: [429, 'TWO_FACTOR_WAIT'],
    limit: [429, 'TWO_FACTOR_SEND_LIMIT'],
    failed: [503, 'TWO_FACTOR_SEND_FAILED']
  } as const
  if (sent !== 'sent') {
    const [status, error] = failures[sent]
    setResponseStatus(event, status)
    return { error }
  }
  return { data: { success: true } }
})
