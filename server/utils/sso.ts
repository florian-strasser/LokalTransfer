import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { RowDataPacket } from 'mysql2'
import type { H3Event } from 'h3'
import { v4 as uuidv4 } from 'uuid'
import { setupDatabase } from '../../app/lib/databaseSetup'
import { createSession, type UserType } from './auth'

// Single sign-on against any OpenID Connect provider — Entra ID, Google
// Workspace, Okta, Keycloak, Authentik, Auth0, Zitadel, whatever the
// organisation already runs. Ported from LokalBoards, which has run it since
// v0.30; the protocol code is the same, the accounts are LokalTransfer's.
//
// The authorization code flow with PKCE, which is what every current provider
// wants and the only flow that keeps the tokens off the browser entirely: the
// browser only ever carries a one-time code, and the exchange for it happens
// from the server, authenticated with the client secret.
//
// The ID token is read for its claims but its signature is not checked, which is
// what OpenID Connect Core §3.1.3.7 allows when the token came straight from the
// token endpoint over TLS to a client that authenticated itself — the channel is
// the proof. Everything that a signature would not cover is checked here
// regardless: the issuer, the audience, the expiry and the nonce.

type Claims = Record<string, unknown>
type ConfigSource = Record<string, unknown>

export type SsoConfig = {
  enabled: boolean
  issuer: string
  clientId: string
  clientSecret: string
  scopes: string
  label: string
  // "auto" creates an account the first time somebody signs in; "existing"
  // refuses anyone who does not already have one, for organisations that want
  // the account list to stay a deliberate thing.
  provision: 'auto' | 'existing'
  allowedDomains: string[]
  adminClaim: string
  adminValue: string
  // Which fields in the provider's response hold the identity. Defaults are the
  // OpenID Connect names; a plain OAuth 2.0 provider often uses its own.
  claimSubject: string
  claimEmail: string
  claimName: string
  // Filled in from discovery unless the provider was configured by hand.
  authorizationUrl: string
  tokenUrl: string
  userinfoUrl: string
}

const truthy = (value: unknown) => value === true || String(value).toLowerCase() === 'true'
const text = (value: unknown) => String(value ?? '')

export const domainList = (value: unknown) =>
  text(value).split(',').map(domain => domain.trim().toLowerCase()).filter(Boolean)

// The OpenID Connect settings, from an object shaped like the runtime config:
// the runtime config itself for the unprefixed provider, or a named provider's
// own settings layered over it. See ssoProviders.ts.
export function ssoConfigFrom(config: ConfigSource): SsoConfig {
  return {
    enabled: truthy(config.ssoEnabled),
    issuer: text(config.ssoIssuer).replace(/\/+$/, ''),
    clientId: text(config.ssoClientId),
    clientSecret: text(config.ssoClientSecret),
    scopes: text(config.ssoScopes) || 'openid profile email',
    label: text(config.ssoLabel) || 'Single sign-on',
    provision: text(config.ssoProvision).toLowerCase() === 'existing' ? 'existing' : 'auto',
    allowedDomains: domainList(config.ssoAllowedDomains),
    adminClaim: text(config.ssoAdminClaim),
    adminValue: text(config.ssoAdminValue),
    claimSubject: text(config.ssoClaimSubject),
    claimEmail: text(config.ssoClaimEmail),
    claimName: text(config.ssoClaimName),
    authorizationUrl: text(config.ssoAuthorizationUrl),
    tokenUrl: text(config.ssoTokenUrl),
    userinfoUrl: text(config.ssoUserinfoUrl)
  }
}

// Whether the instance is configured well enough to offer the button at all.
// Half-configured is the same as off: a button that leads to an error page is
// worse than no button.
export function ssoIsUsable(config: SsoConfig): boolean {
  if (!config.enabled) return false
  if (!config.clientId || !config.clientSecret) return false
  return Boolean(config.issuer || (config.authorizationUrl && config.tokenUrl))
}

/** Where the provider sends the browser back to — what is registered with it. */
export function ssoRedirectUri(event?: H3Event): string {
  return `${text(useRuntimeConfig(event).appUrl).replace(/\/+$/, '')}/api/auth/sso/callback`
}

// The provider's own description of itself. Fetched once and kept per issuer,
// because it changes about as often as the provider does and every sign-in would
// otherwise pay for a second round trip.
type Discovery = {
  authorization_endpoint: string
  token_endpoint: string
  userinfo_endpoint?: string
  issuer: string
}
const discovered = new Map<string, { at: number, document: Discovery }>()
const DISCOVERY_TTL_MS = 60 * 60 * 1000

async function discover(issuer: string): Promise<Discovery> {
  const cached = discovered.get(issuer)
  if (cached && Date.now() - cached.at < DISCOVERY_TTL_MS) return cached.document

  const url = `${issuer}/.well-known/openid-configuration`
  const document = await $fetch<Discovery>(url, { timeout: 10_000 })
  if (!document?.authorization_endpoint || !document?.token_endpoint) {
    throw new Error(`SSO discovery at ${url} returned no endpoints`)
  }
  discovered.set(issuer, { at: Date.now(), document })
  return document
}

export async function resolveEndpoints(config: SsoConfig): Promise<{
  authorizationUrl: string
  tokenUrl: string
  userinfoUrl: string
  issuer: string
}> {
  // Configured by hand: a provider that does not publish a discovery document,
  // or an administrator who would rather pin the three URLs.
  if (config.authorizationUrl && config.tokenUrl) {
    return {
      authorizationUrl: config.authorizationUrl,
      tokenUrl: config.tokenUrl,
      userinfoUrl: config.userinfoUrl,
      issuer: config.issuer
    }
  }

  const document = await discover(config.issuer)
  return {
    authorizationUrl: document.authorization_endpoint,
    tokenUrl: document.token_endpoint,
    userinfoUrl: document.userinfo_endpoint || '',
    issuer: document.issuer
  }
}

// --- the short-lived state that ties one sign-in attempt together -----------

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url')
}

/** The S256 PKCE challenge for a verifier. */
export function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url')
}

/** Constant-time compare for anything secret-shaped: states, nonces. */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(String(a), 'utf8')
  const right = Buffer.from(String(b), 'utf8')
  return left.length === right.length && timingSafeEqual(left, right)
}

// --- claims -----------------------------------------------------------------

// The middle segment of a JWT, without verifying the signature — see the note at
// the top of this file for why that is enough here, and what is checked instead.
export function decodeIdToken(token: string): Claims | null {
  const parts = String(token).split('.')
  if (parts.length !== 3) return null
  try {
    const claims = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8'))
    return claims && typeof claims === 'object' ? claims as Claims : null
  } catch {
    return null
  }
}

export function claimsAreValid(
  claims: Claims | null,
  expected: { issuer: string, clientId: string, nonce: string }
): { ok: true } | { ok: false, reason: string } {
  if (!claims) return { ok: false, reason: 'id_token_unreadable' }

  // The issuer has to be the one we asked, or a token from somewhere else would
  // do just as well.
  const issuer = text(claims.iss).replace(/\/+$/, '')
  if (!expected.issuer || issuer !== expected.issuer.replace(/\/+$/, '')) {
    return { ok: false, reason: 'issuer_mismatch' }
  }

  // And we have to be the audience, or a token minted for another application at
  // the same provider would be accepted here.
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
  if (!audience.map(String).includes(expected.clientId)) {
    return { ok: false, reason: 'audience_mismatch' }
  }

  if (claims.exp && Number(claims.exp) * 1000 < Date.now()) {
    return { ok: false, reason: 'id_token_expired' }
  }

  // The nonce is what makes this token an answer to *this* sign-in rather than a
  // replay of an older one.
  if (!claims.nonce || !safeEqual(text(claims.nonce), expected.nonce)) {
    return { ok: false, reason: 'nonce_mismatch' }
  }

  return { ok: true }
}

// --- the user behind the claims ---------------------------------------------

// Reads one value out of the provider's response.
//
// A field name, or several separated by commas and tried in order — providers
// disagree about where an address lives, and some leave their first choice empty
// rather than absent. Dots step into nested objects, for the providers that wrap
// everything in a `data` or an `attributes`.
//
//   "email"                     → claims.email
//   "email,primary_email"       → whichever of the two has something in it
//   "data.attributes.mail"      → claims.data.attributes.mail
//
// The name as a whole is tried before it is taken apart at its dots: a SAML
// attribute is usually called by a URL or an OID — `http://schemas.xmlsoap.org/
// ws/2005/05/identity/claims/emailaddress`, `urn:oid:0.9.2342.19200300.100.1.3`
// — and read as a path those names find nothing. (LokalBoards read them only as
// paths, and so never found the address under Microsoft's or the OID spelling.)
export function pickClaim(source: Claims, spec: string): string {
  for (const candidate of String(spec).split(',')) {
    const path = candidate.trim()
    if (!path) continue
    let value: unknown = source[path]
    if (value === undefined || value === null) {
      value = source
      for (const step of path.split('.')) {
        value = (value as Claims | undefined)?.[step]
        if (value === undefined || value === null) break
      }
    }
    // A number is a perfectly good subject — GitHub's is one — so anything that
    // is not an object and has some text to it counts.
    if (value !== undefined && value !== null && typeof value !== 'object') {
      const found = String(value).trim()
      if (found) return found
    }
  }
  return ''
}

export type SsoProfile = {
  subject: string
  email: string
  name: string
  isAdmin: boolean
}

export function profileFromClaims(claims: Claims, config: SsoConfig): SsoProfile | null {
  const subject = ssoSubject(claims, config)
  const email = pickClaim(claims, config.claimEmail || 'email,preferred_username').trim().toLowerCase()
  if (!subject || !email || !email.includes('@')) return null

  const name = pickClaim(claims, config.claimName || 'name')
    || [claims.given_name, claims.family_name].filter(Boolean).join(' ').trim()
    || email.split('@')[0]!

  return { subject, email, name: name.slice(0, 255), isAdmin: isAdminByClaim(claims, config) }
}

// An optional claim (an attribute, for SAML) that says who administers this
// instance, so an organisation can run its admin list from its own directory
// rather than here. Matches a string claim or any entry of a list one, which is
// how groups and roles arrive.
export function isAdminByClaim(claims: Claims, config: SsoConfig): boolean {
  if (!config.adminClaim || !config.adminValue) return false
  const value = claims[config.adminClaim]
  const entries = Array.isArray(value) ? value.map(String) : [text(value)]
  return entries.includes(config.adminValue)
}

// The provider's own identifier for this person, which is what the account is
// linked by. Read through the same mapping everywhere, so a configured subject
// field is used consistently — including when the userinfo response is checked
// against the ID token.
export function ssoSubject(claims: Claims, config: SsoConfig): string {
  return pickClaim(claims, config.claimSubject || 'sub')
}

export function domainAllowed(email: string, config: SsoConfig): boolean {
  if (!config.allowedDomains.length) return true
  const domain = email.split('@')[1]?.toLowerCase() || ''
  return config.allowedDomains.includes(domain)
}

// Find the account this subject belongs to, or make one.
//
// Three cases, in order: this subject has signed in before; somebody with this
// address already has an account — a member an administrator added, or a guest —
// and this is the first time they have come through the provider; or nobody has
// this address yet, and a team member's account is made for them.
//
// The second is the one worth being careful about. Linking on a matching address
// is what makes SSO adoptable at all — a team that has been using the instance
// for a year does not want everybody starting again — and it is only safe
// because the address comes from the provider the administrator configured, over
// a channel authenticated with the client secret. It is not a self-declared
// address from a form.
//
// The third is the one place an account comes into being without an
// administrator's hand: the identity provider is the administrator's hand here.
// `NUXT_SSO_PROVISION=existing` keeps the old rule — nobody gets in without an
// account made here first.
export async function findOrCreateUser(
  profile: SsoProfile,
  config: SsoConfig,
  // Which kind of single sign-on this was. Both land in the `account` table
  // beside local passwords, told apart by this, so one person can have a
  // password, an OpenID Connect identity and a SAML identity at once.
  providerId: 'sso' | 'saml' = 'sso',
  retried = false
): Promise<{ userId: string } | { error: string }> {
  const db = setupDatabase()

  const [linked] = await db.execute<RowDataPacket[]>(
    'SELECT `userId` FROM `account` WHERE `providerId` = ? AND `accountId` = ? LIMIT 1',
    [providerId, profile.subject]
  )
  if (linked[0]?.userId) {
    await applyAdminRole(linked[0].userId, profile, config)
    return { userId: linked[0].userId }
  }

  const [existing] = await db.execute<RowDataPacket[]>(
    'SELECT `id` FROM `user` WHERE LOWER(`email`) = ? LIMIT 1',
    [profile.email]
  )

  if (existing[0]?.id) {
    await db.execute(
      'INSERT INTO `account` (`id`, `accountId`, `providerId`, `userId`) VALUES (?, ?, ?, ?)',
      [uuidv4(), profile.subject, providerId, existing[0].id]
    )
    await applyAdminRole(existing[0].id, profile, config)
    return { userId: existing[0].id }
  }

  if (config.provision !== 'auto') return { error: 'no_account' }

  const userId = uuidv4()
  try {
    await db.execute(
      'INSERT INTO `user` (`id`, `name`, `email`, `emailVerified`, `role`, `type`) VALUES (?, ?, ?, 1, ?, \'member\')',
      [userId, profile.name, profile.email, profile.isAdmin ? 'admin' : 'user']
    )
  } catch (error) {
    // `user.email` is unique: two first sign-ins for one address at once (a
    // double click at the provider) and the other one made the account. Go round
    // again and link to it, once.
    if ((error as { code?: string })?.code === 'ER_DUP_ENTRY' && !retried) {
      return findOrCreateUser(profile, config, providerId, true)
    }
    throw error
  }
  await db.execute(
    'INSERT INTO `account` (`id`, `accountId`, `providerId`, `userId`) VALUES (?, ?, ?, ?)',
    [uuidv4(), profile.subject, providerId, userId]
  )
  return { userId }
}

// The directory's answer wins on every sign-in, in both directions: somebody
// added to the admin group becomes an administrator here, and somebody removed
// from it stops being one. Only when the instance is configured to read a claim
// at all — otherwise roles are managed here and SSO must not touch them. Never
// for a guest: a guest is not an administrator whatever a directory says.
async function applyAdminRole(userId: string, profile: SsoProfile, config: SsoConfig) {
  if (!config.adminClaim || !config.adminValue) return
  await setupDatabase().execute(
    'UPDATE `user` SET `role` = ? WHERE `id` = ? AND `type` = \'member\'',
    [profile.isAdmin ? 'admin' : 'user', userId]
  )
}

/**
 * Start the session for an account single sign-on found, the same way signing in
 * with a password or a magic link would. A deactivated account stays out, and a
 * guest gets a guest's short session and upload page.
 */
export async function startSsoSession(
  event: H3Event,
  userId: string
): Promise<{ ok: true, type: UserType } | { ok: false, reason: string }> {
  const [users] = await setupDatabase().execute<RowDataPacket[]>(
    'SELECT `type`, `banned` FROM `user` WHERE `id` = ?',
    [userId]
  )
  const user = users[0]
  if (!user) return { ok: false, reason: 'session_failed' }
  if (user.banned) return { ok: false, reason: 'account_disabled' }

  const type: UserType = user.type === 'guest' ? 'guest' : 'member'
  const session = await createSession(event, userId, type)
  if (session.error) return { ok: false, reason: 'session_failed' }
  return { ok: true, type }
}

/** Where somebody lands after signing in: their upload page, or the dashboard. */
export const landingFor = (type: UserType) => (type === 'guest' ? '/send' : '/dashboard')
