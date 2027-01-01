// A SAML 2.0 identity provider's half, for testing the service-provider side:
// it builds responses and signs their assertions with a real key, so the
// signature check being tested is the actual one. Taken from LokalBoards'
// tests/saml/fake-idp.mjs, without its HTTP server — the tests here post the
// response themselves, which is all the browser does in between.
//
// It can also be asked to misbehave, which is the more important half: a wrong
// key, a wrong audience, an expired window, a replay, and a signature-wrapping
// attempt. A test that only ever sends valid assertions proves very little
// about an implementation whose whole job is rejecting invalid ones.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { SignedXml } from 'xml-crypto'

// A self-signed certificate, generated per run.
export function makeKeyPair() {
  const dir = mkdtempSync(join(tmpdir(), 'saml-'))
  const key = join(dir, 'key.pem')
  const cert = join(dir, 'cert.pem')
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
    '-keyout', key, '-out', cert, '-days', '2', '-subj', '/CN=fake-idp.test'
  ], { stdio: 'ignore' })
  const pair = { privateKey: readFileSync(key, 'utf8'), certificate: readFileSync(cert, 'utf8'),
    cleanup: () => rmSync(dir, { recursive: true, force: true }) }
  return pair
}

const iso = (offsetSeconds = 0) => new Date(Date.now() + offsetSeconds * 1000).toISOString()

export function buildResponse({
  issuer, audience, recipient, inResponseTo,
  nameId = 'alex@example.test',
  attributes = {},
  notBefore = -60, notOnOrAfter = 300,
  assertionId = '_' + randomUUID(),
  responseId = '_' + randomUUID()
} = {}) {
  const attributeXml = Object.entries(attributes).map(([name, value]) => {
    const values = (Array.isArray(value) ? value : [value])
      .map(v => `<saml:AttributeValue xsi:type="xs:string">${v}</saml:AttributeValue>`).join('')
    return `<saml:Attribute Name="${name}" NameFormat="urn:oasis:names:tc:SAML:2.0:attrname-format:unspecified">${values}</saml:Attribute>`
  }).join('')

  const assertion = `<saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ID="${assertionId}" Version="2.0" IssueInstant="${iso()}">`
    + `<saml:Issuer>${issuer}</saml:Issuer>`
    + `<saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">${nameId}</saml:NameID>`
    + `<saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer">`
    + `<saml:SubjectConfirmationData ${inResponseTo ? `InResponseTo="${inResponseTo}" ` : ''}NotOnOrAfter="${iso(notOnOrAfter)}" Recipient="${recipient}"/>`
    + `</saml:SubjectConfirmation></saml:Subject>`
    + `<saml:Conditions NotBefore="${iso(notBefore)}" NotOnOrAfter="${iso(notOnOrAfter)}">`
    + `<saml:AudienceRestriction><saml:Audience>${audience}</saml:Audience></saml:AudienceRestriction></saml:Conditions>`
    + `<saml:AuthnStatement AuthnInstant="${iso()}" SessionIndex="${assertionId}">`
    + `<saml:AuthnContext><saml:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport</saml:AuthnContextClassRef></saml:AuthnContext></saml:AuthnStatement>`
    + (attributeXml ? `<saml:AttributeStatement>${attributeXml}</saml:AttributeStatement>` : '')
    + `</saml:Assertion>`

  const response = `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="${responseId}" Version="2.0" IssueInstant="${iso()}" Destination="${recipient}"${inResponseTo ? ` InResponseTo="${inResponseTo}"` : ''}>`
    + `<saml:Issuer>${issuer}</saml:Issuer>`
    + `<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>`
    + assertion + `</samlp:Response>`

  return { response, assertionId, responseId }
}

// Signs the assertion inside the response, the way providers do.
export function signAssertion(xml, assertionId, privateKey, { corruptAfterSigning = false } = {}) {
  const sig = new SignedXml({ privateKey, signatureAlgorithm: 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256' })
  sig.addReference({
    xpath: `//*[local-name(.)='Assertion']`,
    transforms: ['http://www.w3.org/2000/09/xmldsig#enveloped-signature', 'http://www.w3.org/2001/10/xml-exc-c14n#'],
    digestAlgorithm: 'http://www.w3.org/2001/04/xmlenc#sha256'
  })
  sig.canonicalizationAlgorithm = 'http://www.w3.org/2001/10/xml-exc-c14n#'
  sig.computeSignature(xml, { location: { reference: `//*[local-name(.)='Assertion']/*[local-name(.)='Issuer']`, action: 'after' } })
  let signed = sig.getSignedXml()
  if (corruptAfterSigning) {
    // Change the subject after signing: the signature no longer covers what the
    // document says, which is exactly what must be caught.
    signed = signed.replace('alex@example.test', 'attacker@example.test')
  }
  return signed
}
