import { buildSaml } from '../../../utils/saml'
import { requestedProvider } from '../../../utils/ssoProviders'
import { logger } from '../../../utils/logger'

// Step one: build an AuthnRequest and send the browser to the provider with it.
//
// No state cookie of our own here, unlike the OpenID Connect flow. SAML carries
// its own: the request id travels in the response as `InResponseTo`, and the
// assertion is signed, so the answer proves which question it answers. Building
// the request records its id (SamlRequestCache, in saml.ts), and the ACS accepts
// an answer naming it once and within the hour.
export default defineEventHandler(async (event) => {
  const provider = requestedProvider('saml', String(getQuery(event).provider || ''), event)
  if (!provider) {
    setResponseStatus(event, 404)
    return { error: 'SAML_NOT_CONFIGURED' }
  }

  try {
    const url = await buildSaml(provider.config, event, provider.id).getAuthorizeUrlAsync('/dashboard', {})
    return sendRedirect(event, url, 302)
  } catch (error) {
    logger.error('SAML start failed', error)
    return sendRedirect(event, '/?sso_error=provider_unreachable', 302)
  }
})
