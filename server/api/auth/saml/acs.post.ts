import type { H3Event } from 'h3'
import { domainAllowed, findOrCreateUser, landingFor, startSsoSession } from '../../../utils/sso'
import { acceptAssertion, buildSaml, profileFromAssertion } from '../../../utils/saml'
import { requestedProvider } from '../../../utils/ssoProviders'
import { logger } from '../../../utils/logger'

// Step two: the assertion consumer service. The provider POSTs a signed response
// here through the browser.
//
// `validatePostResponseAsync` is where the security lives: it checks the XML
// signature against the configured certificate, that the signature covers the
// assertion actually being read (which is the defence against signature
// wrapping), the audience, the destination, the conditions, the clock, and —
// when the answer names a request — that it is one this instance sent and has
// not been answered yet. It throws on anything it does not like, and everything
// it throws for is a refusal here — there is no partial acceptance.
const fail = (event: H3Event, reason: string) =>
  sendRedirect(event, `/?sso_error=${encodeURIComponent(reason)}`, 302)

export default defineEventHandler(async (event) => {
  // Which provider this response belongs to. With one configured it is that
  // one; with several, the ACS carries the provider's name — `?provider=partner`
  // — because each is registered with its own URL at its own end.
  const provider = requestedProvider('saml', String(getQuery(event).provider || ''), event)
  if (!provider) {
    setResponseStatus(event, 404)
    return { error: 'SAML_NOT_CONFIGURED' }
  }
  const { config } = provider

  try {
    const body = await readBody<Record<string, unknown>>(event)
    const samlResponse = String(body?.SAMLResponse || '')
    if (!samlResponse) return fail(event, 'no_assertion')

    const { profile: assertion } = await buildSaml(config, event, provider.id).validatePostResponseAsync({
      SAMLResponse: samlResponse,
      RelayState: String(body?.RelayState || '')
    })
    if (!assertion) return fail(event, 'no_assertion')

    // Provider-initiated sign-in only where it is allowed, every assertion used
    // once, and the issuer pinned where one is configured.
    const accepted = await acceptAssertion(assertion, config)
    if (!accepted.ok) return fail(event, accepted.reason)

    const profile = profileFromAssertion(assertion, config)
    if (!profile) return fail(event, 'no_email')
    if (!domainAllowed(profile.email, config)) return fail(event, 'domain_not_allowed')

    const result = await findOrCreateUser(profile, config, 'saml')
    if ('error' in result) return fail(event, result.error)

    const session = await startSsoSession(event, result.userId)
    if (!session.ok) return fail(event, session.reason)

    // `RelayState` is echoed by the provider rather than trusted from it: a guest
    // always lands on their upload page, and anything that is not a path on this
    // instance goes to the dashboard instead, so a crafted response cannot use us
    // as an open redirect.
    const relay = String(body?.RelayState || '')
    const destination = session.type === 'member' && /^\/[^/\\]/.test(relay) ? relay : landingFor(session.type)
    return sendRedirect(event, destination, 302)
  } catch (error) {
    // node-saml throws for a bad signature, a wrong audience, an expired
    // assertion and a replayed one alike. The visitor is told the sign-in could
    // not be verified; the detail goes to the log, where it belongs.
    logger.error('SAML assertion rejected', error)
    return fail(event, 'assertion_invalid')
  }
})
