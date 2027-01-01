import { buildSaml, pem } from '../../../utils/saml'
import { requestedProvider } from '../../../utils/ssoProviders'

// The document to hand an administrator setting this up at the other end: our
// entity id, where to send assertions, and which name identifier we want. Most
// providers can be pointed at this URL and configure themselves from it.
//
// It carries no secrets — it is the public half of the arrangement, and the same
// information the provider would otherwise be typed by hand.
export default defineEventHandler((event) => {
  const provider = requestedProvider('saml', String(getQuery(event).provider || ''), event)
  if (!provider) {
    setResponseStatus(event, 404)
    return { error: 'SAML_NOT_CONFIGURED' }
  }
  const { config } = provider

  // The encryption certificate goes in the document when one is configured: that
  // is how a provider learns which key to encrypt assertions for.
  const xml = buildSaml(config, event, provider.id).generateServiceProviderMetadata(
    config.decryptionCert ? pem(config.decryptionCert, 'CERTIFICATE') : null,
    null
  )
  setResponseHeader(event, 'Content-Type', 'application/samlmetadata+xml')
  setResponseHeader(event, 'Content-Disposition', 'inline; filename="lokaltransfer-sp-metadata.xml"')
  return xml
})
