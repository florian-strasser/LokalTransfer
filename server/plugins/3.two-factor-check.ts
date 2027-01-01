import { instanceRequiresTwoFactor, twoFactorAvailable } from '../utils/twoFactor'
import { logger } from '../utils/logger'

// An instance that asks every member for a code by e-mail, with no mail server
// to send one through, lets no member in with a password: the code cannot go
// out, and a sign-in without it is refused rather than let through. Said once at
// startup, where whoever set the variables will look, as well as to everybody
// who then tries to sign in. As in LokalBoards.
export default defineNitroPlugin(() => {
  if (instanceRequiresTwoFactor() && !twoFactorAvailable()) {
    logger.error(
      'NUXT_REQUIRE_TWO_FACTOR is set but NUXT_EMAIL_HOST is not: no sign-in code can be sent, '
      + 'so no member can sign in with a password until a mail server is configured.'
    )
  }
})
