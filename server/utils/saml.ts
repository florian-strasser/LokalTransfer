import { createHash } from 'node:crypto'
import type { ResultSetHeader, RowDataPacket } from 'mysql2'
import type { H3Event } from 'h3'
import {
  SAML,
  ValidateInResponseTo,
  type CacheItem,
  type CacheProvider,
  type Profile,
  type SignatureAlgorithm
} from '@node-saml/node-saml'
import { setupDatabase } from '../../app/lib/databaseSetup'
import { logger } from './logger'
import { domainList, isAdminByClaim, pickClaim, type SsoConfig, type SsoProfile } from './sso'

// SAML 2.0, for the organisations whose identity provider speaks that and not
// OpenID Connect — which in practice means a good deal of higher education,
// public administration and anything bought before about 2015. Ported from
// LokalBoards.
//
// The signature checking is `@node-saml/node-saml`, deliberately. Everything
// dangerous about SAML lives in the XML: canonicalisation, which element a
// signature actually covers, and the signature-wrapping family of attacks that
// have produced authentication bypasses in library after library for fifteen
// years. That is not a thing to hand-roll for the sake of one fewer dependency.
// What is written here is the part that is ours: configuration, the profile,
// and the policy about who is allowed in.

type ConfigSource = Record<string, unknown>

export type SamlConfig = SsoConfig & {
  entryPoint: string
  // The provider's signing certificate, PEM or bare base64. Several may be
  // given, separated by commas, which is how a certificate rollover is survived:
  // both are accepted while the provider swaps one for the other.
  idpCert: string[]
  idpIssuer: string
  entityId: string
  identifierFormat: string
  signatureAlgorithm: string
  clockSkewSeconds: number
  disableRequestedAuthnContext: boolean
  wantResponseSigned: boolean
  // The private key assertions encrypted for us are decrypted with, and the
  // certificate that goes in our metadata for the provider to encrypt with.
  decryptionKey: string
  decryptionCert: string
  // Whether to accept an assertion nobody here asked for — somebody starting at
  // their provider's portal rather than at our sign-in page.
  allowIdpInitiated: boolean
}

const truthy = (value: unknown) => value === true || String(value).toLowerCase() === 'true'
const text = (value: unknown) => String(value ?? '')

// A certificate as node-saml wants it: base64 with no PEM armour and no
// whitespace. Administrators paste all three forms, so all three are accepted.
function normaliseCert(value: string): string {
  return value
    .replace(/-----BEGIN CERTIFICATE-----/g, '')
    .replace(/-----END CERTIFICATE-----/g, '')
    .replace(/\s+/g, '')
}

// A key pasted into an environment variable arrives in every shape: with the PEM
// armour, without it, with real newlines, or with the `\n` escapes that survive
// a Docker environment file. All four have to work, because getting this wrong
// produces a decryption failure with nothing to suggest why.
export function pem(value: string, label: string): string {
  const body = value.replace(/\\n/g, '\n').trim()
  if (!body) return ''
  if (body.includes('-----BEGIN')) return body
  const lines = body.replace(/\s+/g, '').match(/.{1,64}/g)?.join('\n') ?? ''
  return `-----BEGIN ${label}-----\n${lines}\n-----END ${label}-----`
}

// The SAML settings, from an object shaped like the runtime config — the same
// two ways as `ssoConfigFrom`. See ssoProviders.ts.
export function samlConfigFrom(config: ConfigSource): SamlConfig {
  const base = text(config.appUrl).replace(/\/+$/, '')

  return {
    // The policy half is shared with OpenID Connect: who may sign in, whether
    // accounts are created, which claim makes an administrator.
    enabled: truthy(config.samlEnabled),
    label: text(config.samlLabel) || 'SAML single sign-on',
    provision: text(config.samlProvision || config.ssoProvision).toLowerCase() === 'existing' ? 'existing' : 'auto',
    allowedDomains: domainList(config.samlAllowedDomains || config.ssoAllowedDomains),
    adminClaim: text(config.samlAdminAttribute),
    adminValue: text(config.samlAdminValue),
    // SAML attribute names are usually URNs rather than words, so the mapping
    // matters more here than it does for OpenID Connect.
    claimSubject: text(config.samlAttributeSubject),
    claimEmail: text(config.samlAttributeEmail),
    claimName: text(config.samlAttributeName),

    // The parts that are SAML's own.
    entryPoint: text(config.samlEntryPoint),
    idpCert: text(config.samlIdpCert).split(',').map(normaliseCert).filter(Boolean),
    idpIssuer: text(config.samlIdpIssuer),
    // Our own name in the exchange. Defaults to the instance's URL, which is what
    // most providers expect to be given as the entity id.
    entityId: text(config.samlEntityId) || base || 'lokaltransfer',
    identifierFormat: text(config.samlIdentifierFormat) || 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
    signatureAlgorithm: text(config.samlSignatureAlgorithm) || 'sha256',
    clockSkewSeconds: Number(config.samlClockSkewSeconds || 60),
    disableRequestedAuthnContext: truthy(config.samlDisableRequestedAuthnContext),
    wantResponseSigned: truthy(config.samlWantResponseSigned),
    decryptionKey: pem(text(config.samlDecryptionKey), 'PRIVATE KEY'),
    decryptionCert: normaliseCert(text(config.samlDecryptionCert)),
    allowIdpInitiated: truthy(config.samlAllowIdpInitiated),

    // Unused here, but the shared type carries them.
    issuer: '',
    clientId: '',
    clientSecret: '',
    scopes: '',
    authorizationUrl: '',
    tokenUrl: '',
    userinfoUrl: ''
  }
}

// Enabled, and enough of it filled in to work. Anything less behaves as off.
export function samlIsUsable(config: SamlConfig): boolean {
  return Boolean(config.enabled && config.entryPoint && config.idpCert.length && config.entityId)
}

// Where the provider posts its answer. With several providers configured, each
// gets its own — the name in the query string is how the response is matched
// back to the provider whose certificate should verify it.
export function samlCallbackUrl(event?: H3Event, providerId?: string): string {
  const url = `${text(useRuntimeConfig(event).appUrl).replace(/\/+$/, '')}/api/auth/saml/acs`
  return providerId && providerId !== 'saml' ? `${url}?provider=${encodeURIComponent(providerId)}` : url
}

/** How long an AuthnRequest may wait for its answer (MFA, a forgotten password …). */
export const SAML_REQUEST_TTL_MS = 60 * 60 * 1000

// node-saml remembers the id of every AuthnRequest it sends so that the answer
// can be checked against it — but only if asked to, and only in a cache that by
// default lives inside the SAML instance. buildSaml() makes a new instance per
// request, so that cache would never hold the id by the time the answer came
// back. This one keeps the ids in `saml_assertions_seen`, beside the assertion
// ids, so it survives the instance, a restart between the redirect and the
// answer, and a second process. Rows are `req:<sha256(provider, id)>`, which no
// assertion id can collide with (an XML ID cannot contain a colon), and they
// expire with the rest of that table.
export class SamlRequestCache implements CacheProvider {
  constructor(
    private readonly scope: string,
    private readonly ttlMs: number = SAML_REQUEST_TTL_MS
  ) {}

  private key(requestId: string): string {
    return `req:${createHash('sha256').update(`${this.scope}\n${requestId}`).digest('hex')}`
  }

  // node-saml compares the issue time against requestIdExpirationPeriodMs.
  private issuedAt(expiresAt: Date | string): string {
    return new Date(new Date(expiresAt).getTime() - this.ttlMs).toISOString()
  }

  async saveAsync(requestId: string, value: string): Promise<CacheItem | null> {
    await setupDatabase().execute(
      'INSERT INTO `saml_assertions_seen` (`id`, `expiresAt`) VALUES (?, ?) ON DUPLICATE KEY UPDATE `expiresAt` = VALUES(`expiresAt`)',
      [this.key(requestId), new Date(Date.now() + this.ttlMs)]
    )
    return { value, createdAt: Date.now() }
  }

  async getAsync(requestId: string): Promise<string | null> {
    if (!requestId) return null
    const [rows] = await setupDatabase().execute<RowDataPacket[]>(
      'SELECT `expiresAt` FROM `saml_assertions_seen` WHERE `id` = ? AND `expiresAt` > NOW()',
      [this.key(requestId)]
    )
    return rows[0] ? this.issuedAt(rows[0].expiresAt) : null
  }

  async removeAsync(requestId: string | null): Promise<string | null> {
    if (!requestId) return null
    await setupDatabase().execute('DELETE FROM `saml_assertions_seen` WHERE `id` = ?', [this.key(requestId)])
    return requestId
  }

  // Read and removed as one: of two copies of one answer arriving at the same
  // moment, only the request that deletes the row gets its value, so a request
  // is answered once even then. node-saml 5.2 uses this when it is there.
  async consumeAsync(requestId: string): Promise<string | null> {
    if (!requestId) return null
    const db = setupDatabase()
    const [rows] = await db.execute<RowDataPacket[]>(
      'SELECT `expiresAt` FROM `saml_assertions_seen` WHERE `id` = ? AND `expiresAt` > NOW()',
      [this.key(requestId)]
    )
    if (!rows[0]) return null
    const [deleted] = await db.execute<ResultSetHeader>(
      'DELETE FROM `saml_assertions_seen` WHERE `id` = ? AND `expiresAt` > NOW()',
      [this.key(requestId)]
    )
    return deleted.affectedRows === 1 ? this.issuedAt(rows[0].expiresAt) : null
  }
}

export function buildSaml(config: SamlConfig, event?: H3Event, providerId?: string): SAML {
  return new SAML({
    entryPoint: config.entryPoint,
    issuer: config.entityId,
    callbackUrl: samlCallbackUrl(event, providerId),
    idpCert: config.idpCert.length === 1 ? config.idpCert[0]! : config.idpCert,
    // The assertion must be signed. That is the one that is not negotiable: the
    // assertion is what carries the identity, and its signature covers the
    // subject, the conditions and the attributes together — node-saml checks
    // that the signature covers the assertion it then reads, which is the
    // defence against the signature-wrapping family of attacks.
    wantAssertionsSigned: true,
    // Signing the *response* around it as well is defence in depth, and off by
    // default because most providers do not do it: Entra ID and Okta both sign
    // the assertion alone unless told otherwise.
    wantAuthnResponseSigned: config.wantResponseSigned,
    audience: config.entityId,
    // Passed on, but not relied on: node-saml only compares `idpIssuer` for
    // logout messages. The check that matters is made in acceptAssertion().
    idpIssuer: config.idpIssuer || undefined,
    identifierFormat: config.identifierFormat || null,
    signatureAlgorithm: config.signatureAlgorithm as SignatureAlgorithm,
    acceptedClockSkewMs: Math.max(0, config.clockSkewSeconds) * 1000,
    disableRequestedAuthnContext: config.disableRequestedAuthnContext,
    // We do not sign our own requests: it needs a key pair on this side, most
    // providers do not require it, and an unsigned AuthnRequest gives away
    // nothing — the response is what carries the identity, and that is signed.
    racComparison: 'exact',
    // An answer that names a request must name one this instance sent, for this
    // provider, within the hour — and each request can be answered once. One
    // that names none is a provider-initiated sign-in, which the ACS refuses
    // unless it is switched on.
    validateInResponseTo: ValidateInResponseTo.ifPresent,
    requestIdExpirationPeriodMs: SAML_REQUEST_TTL_MS,
    cacheProvider: new SamlRequestCache(providerId || 'saml'),
    // Encrypted assertions, where the provider requires them.
    ...(config.decryptionKey ? { decryptionPvk: config.decryptionKey } : {})
  })
}

// Records that an assertion has been used, and says whether it had been used
// before. The insert is the check: the id is the primary key, so two requests
// racing with the same assertion cannot both win — the second one gets a
// duplicate-key error and is refused. Run for every assertion, solicited or not.
export async function consumeAssertion(id: string, notOnOrAfter: Date | null): Promise<boolean> {
  if (!id) return false
  const db = setupDatabase()
  // Kept until it could not be valid anyway, with an hour's grace for clocks.
  const expires = notOnOrAfter && !Number.isNaN(notOnOrAfter.getTime())
    ? new Date(notOnOrAfter.getTime() + 60 * 60 * 1000)
    : new Date(Date.now() + 24 * 60 * 60 * 1000)
  try {
    await db.execute('INSERT INTO `saml_assertions_seen` (`id`, `expiresAt`) VALUES (?, ?)', [id.slice(0, 255), expires])
  } catch (error) {
    if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') return false
    throw error
  }
  // Opportunistic tidying, on the way past.
  db.execute('DELETE FROM `saml_assertions_seen` WHERE `expiresAt` < NOW()').catch(() => {})
  return true
}

type ParsedAssertion = {
  Assertion?: {
    $?: { ID?: string }
    Conditions?: { $?: { NotOnOrAfter?: string } }[]
  }
}

/**
 * The assertion's own id, which SAML requires to be unique. Where a provider
 * leaves it off, the assertion's bytes are hashed instead — a replay is the same
 * bytes, and two genuine sign-ins never are, since each carries its own instant.
 */
export function assertionIdOf(assertion: Profile): string {
  const parsed = assertion.getAssertion?.() as ParsedAssertion | undefined
  const id = text(parsed?.Assertion?.$?.ID)
  if (id) return id
  const xml = assertion.getAssertionXml?.() ?? ''
  return xml ? `sha256:${createHash('sha256').update(xml).digest('hex')}` : ''
}

/** The latest moment the assertion could still be presented, from its conditions or session. */
export function assertionWindowOf(assertion: Profile): Date | null {
  const parsed = assertion.getAssertion?.() as ParsedAssertion | undefined
  const candidates = [assertion.sessionNotOnOrAfter, parsed?.Assertion?.Conditions?.[0]?.$?.NotOnOrAfter]
    .filter(Boolean)
    .map(value => new Date(String(value)).getTime())
    .filter(time => !Number.isNaN(time))
  return candidates.length ? new Date(Math.max(...candidates)) : null
}

/**
 * The ACS policy for an assertion node-saml has already verified (signature,
 * audience, destination, conditions, clock, and — when it names one — the
 * request it answers): provider-initiated sign-in only where it is allowed, each
 * assertion used once, and the issuer pinned where a name is configured.
 */
export async function acceptAssertion(
  assertion: Profile,
  config: SamlConfig
): Promise<{ ok: true } | { ok: false, reason: string }> {
  // An assertion carrying no `InResponseTo` answers no request of ours: it is a
  // provider-initiated sign-in. A normal thing to want, but a bearer token with
  // nothing tying it to this browser, so it is refused unless switched on.
  const solicited = Boolean(assertion.inResponseTo)
  if (!solicited && !config.allowIdpInitiated) {
    logger.warn('Unsolicited SAML assertion refused (not enabled)')
    return { ok: false, reason: 'idp_initiated_disabled' }
  }

  // Each assertion may be used once, solicited or not.
  const assertionId = assertionIdOf(assertion)
  if (!assertionId || !(await consumeAssertion(assertionId, assertionWindowOf(assertion)))) {
    logger.warn('SAML assertion replayed or unidentifiable')
    return { ok: false, reason: 'assertion_replayed' }
  }

  // Pin the provider by name as well as by key, where a name is configured.
  if (config.idpIssuer && text(assertion.issuer) !== config.idpIssuer) {
    logger.warn('SAML assertion from an unexpected issuer', { issuer: text(assertion.issuer) || '(none)' })
    return { ok: false, reason: 'issuer_mismatch' }
  }

  return { ok: true }
}

// What a provider sends back, flattened into the same shape OpenID Connect
// produces, so one set of provisioning rules serves both.
//
// SAML attribute names are rarely friendly: an address arrives as `email`, or
// `mail`, or the full `urn:oid:0.9.2342.19200300.100.1.3`, depending on who
// configured the provider. The defaults cover the common spellings and the
// mapping settings cover the rest.
export function profileFromAssertion(assertion: Record<string, unknown>, config: SamlConfig): SsoProfile | null {
  // node-saml puts the attributes at the top level and keeps the NameID in
  // `nameID`; multi-valued attributes arrive as arrays.
  const flat: Record<string, unknown> = { ...assertion }
  const attributes = assertion.attributes
  if (attributes && typeof attributes === 'object') Object.assign(flat, attributes)

  const subject = pickClaim(flat, config.claimSubject || 'nameID') || pickClaim(flat, 'nameID')

  const email = pickClaim(
    flat,
    config.claimEmail
    || 'email,mail,emailAddress,urn:oid:0.9.2342.19200300.100.1.3,http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress,nameID'
  ).trim().toLowerCase()

  if (!subject || !email || !email.includes('@')) return null

  const name = pickClaim(
    flat,
    config.claimName
    || 'displayName,name,cn,urn:oid:2.16.840.1.113730.3.1.241,http://schemas.microsoft.com/identity/claims/displayname'
  )
  || [
    pickClaim(flat, 'givenName,http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname'),
    pickClaim(flat, 'sn,surname,http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname')
  ].filter(Boolean).join(' ').trim()
  || email.split('@')[0]!

  return { subject, email, name: name.slice(0, 255), isAdmin: isAdminByClaim(flat, config) }
}
