import { scryptSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { hashCode, newCode, readCode, twoFactorStateOf } from '../../server/utils/twoFactor'
import {
  claimsAreValid,
  decodeIdToken,
  domainAllowed,
  pickClaim,
  profileFromClaims,
  ssoConfigFrom,
  ssoIsUsable
} from '../../server/utils/sso'
import { pem, profileFromAssertion, samlConfigFrom, samlIsUsable } from '../../server/utils/saml'
import { renderTwoFactorCodeEmail, type EmailContext } from '../../server/utils/emailTemplates'
import { LOCALES } from '../../app/utils/locales'

// The parts of two-factor sign-in and single sign-on that are rules rather
// than requests. The flows themselves run against a real server in
// test/e2e/signIn.test.ts.

describe('two-factor codes', () => {
  it('are six digits, leading zeros kept', () => {
    for (let i = 0; i < 200; i++) expect(newCode()).toMatch(/^\d{6}$/)
  })

  it('are read the way people type and copy them', () => {
    expect(readCode('123456')).toBe('123456')
    expect(readCode('123 456')).toBe('123456')
    expect(readCode('123-456')).toBe('123456')
    expect(readCode(12345)).toBeNull()
    expect(readCode('12345a')).toBeNull()
    expect(readCode('1234567')).toBeNull()
    expect(readCode(undefined)).toBeNull()
  })

  it('are kept hashed with their row, so a code is good for its own row only', async () => {
    const hash = await hashCode('a', '123456')
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
    expect(await hashCode('a', '123456')).toBe(hash)
    expect(await hashCode('b', '123456')).not.toBe(hash)
  })

  // A fast hash of six digits is searched in a second by whoever has the table,
  // so the cost is part of what is promised here.
  it('are hashed with scrypt, at a cost that makes searching them slow', async () => {
    expect(await hashCode('a', '123456'))
      .toBe(scryptSync('123456', 'a', 32, { N: 2 ** 14, r: 8, p: 5 }).toString('hex'))
  })

  it('are asked for when the owner, an administrator or the instance says so', () => {
    const off = { requireTwoFactor: '' }
    const on = { requireTwoFactor: 'true' }
    expect(twoFactorStateOf({ twoFactor: 0, twoFactorRequired: 0 }, off)).toEqual({ own: false, required: null, enabled: false })
    expect(twoFactorStateOf({ twoFactor: 1, twoFactorRequired: 0 }, off).enabled).toBe(true)
    expect(twoFactorStateOf({ twoFactor: 0, twoFactorRequired: 1 }, off).required).toBe('admin')
    expect(twoFactorStateOf({ twoFactor: 0, twoFactorRequired: 1 }, on).required).toBe('instance')
    expect(twoFactorStateOf({}, { requireTwoFactor: 'no' }).enabled).toBe(false)
  })
})

describe('the code mail', () => {
  const ctx: EmailContext = {
    appName: 'LokalTransfer',
    appUrl: 'https://transfer.example.com',
    language: 'en',
    timezone: 'UTC',
    theme: { primary: '#CC0030', primaryDark: '#DE0F3B' }
  }

  it('shows the code, but not in the subject a locked phone shows', () => {
    const mail = renderTwoFactorCodeEmail(ctx, { name: 'Alex', code: '042195', purpose: 'sign-in' })
    expect(mail.html).toContain('>042195</td>')
    expect(mail.subject).not.toContain('042195')
  })

  it('escapes the name', () => {
    const mail = renderTwoFactorCodeEmail(ctx, { name: '<b>Alex</b>', code: '000000', purpose: 'enable' })
    expect(mail.html).not.toContain('<b>Alex</b>')
  })

  it.each(LOCALES)('renders every purpose in %s', (language) => {
    for (const purpose of ['sign-in', 'enable', 'disable'] as const) {
      const mail = renderTwoFactorCodeEmail({ ...ctx, language }, { name: 'Alex', code: '123456', purpose })
      expect(mail.subject.length).toBeGreaterThan(0)
      expect(mail.html).not.toMatch(/\{(name|appName)\}/)
    }
  })
})

describe('OpenID Connect', () => {
  const base = { ssoEnabled: 'true', ssoIssuer: 'https://idp.example.com/', ssoClientId: 'client', ssoClientSecret: 'secret' }

  it('is off until it is configured well enough to work', () => {
    expect(ssoIsUsable(ssoConfigFrom(base))).toBe(true)
    expect(ssoIsUsable(ssoConfigFrom({ ...base, ssoEnabled: '' }))).toBe(false)
    expect(ssoIsUsable(ssoConfigFrom({ ...base, ssoClientSecret: '' }))).toBe(false)
    expect(ssoIsUsable(ssoConfigFrom({ ...base, ssoIssuer: '' }))).toBe(false)
    // An issuer's trailing slash is not part of its name.
    expect(ssoConfigFrom(base).issuer).toBe('https://idp.example.com')
  })

  const claims = { iss: 'https://idp.example.com', aud: 'client', exp: Date.now() / 1000 + 60, nonce: 'n-1' }
  const expected = { issuer: 'https://idp.example.com', clientId: 'client', nonce: 'n-1' }

  it('accepts a token for this client, from this issuer, answering this sign-in', () => {
    expect(claimsAreValid(claims, expected)).toEqual({ ok: true })
    expect(claimsAreValid({ ...claims, aud: ['other', 'client'] }, expected)).toEqual({ ok: true })
  })

  it.each([
    [{ iss: 'https://evil.example.com' }, 'issuer_mismatch'],
    [{ aud: 'another-app' }, 'audience_mismatch'],
    [{ exp: Date.now() / 1000 - 60 }, 'id_token_expired'],
    [{ nonce: 'an-older-one' }, 'nonce_mismatch'],
    [{ nonce: undefined }, 'nonce_mismatch']
  ])('refuses %o: %s', (change, reason) => {
    expect(claimsAreValid({ ...claims, ...change }, expected)).toEqual({ ok: false, reason })
  })

  it('reads the middle of a token, and nothing that is not one', () => {
    const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
    expect(decodeIdToken(`${part({ alg: 'RS256' })}.${part({ sub: '1' })}.sig`)).toEqual({ sub: '1' })
    expect(decodeIdToken('not-a-token')).toBeNull()
    expect(decodeIdToken('a.b.c')).toBeNull()
  })

  it('finds a claim by name, by the first of several, or by path', () => {
    const source = { email: '', mail: 'a@example.com', data: { attributes: { name: 'Alex' } }, id: 42 }
    expect(pickClaim(source, 'email,mail')).toBe('a@example.com')
    expect(pickClaim(source, 'data.attributes.name')).toBe('Alex')
    expect(pickClaim(source, 'id')).toBe('42')
    expect(pickClaim(source, 'missing')).toBe('')
  })

  it('makes a profile only with a subject and an address', () => {
    const config = ssoConfigFrom(base)
    expect(profileFromClaims({ sub: 'u1', email: 'Alex@Example.com', name: 'Alex' }, config))
      .toEqual({ subject: 'u1', email: 'alex@example.com', name: 'Alex', isAdmin: false })
    expect(profileFromClaims({ sub: 'u1' }, config)).toBeNull()
    expect(profileFromClaims({ email: 'a@example.com' }, config)).toBeNull()
  })

  it('reads the administrator role from a group claim, list or single', () => {
    const config = ssoConfigFrom({ ...base, ssoAdminClaim: 'groups', ssoAdminValue: 'admins' })
    expect(profileFromClaims({ sub: 'u', email: 'a@b.c', groups: ['staff', 'admins'] }, config)?.isAdmin).toBe(true)
    expect(profileFromClaims({ sub: 'u', email: 'a@b.c', groups: 'admins' }, config)?.isAdmin).toBe(true)
    expect(profileFromClaims({ sub: 'u', email: 'a@b.c', groups: ['staff'] }, config)?.isAdmin).toBe(false)
  })

  it('keeps out e-mail domains that are not on the list', () => {
    const config = ssoConfigFrom({ ...base, ssoAllowedDomains: 'example.com, Partner.example' })
    expect(domainAllowed('a@example.com', config)).toBe(true)
    expect(domainAllowed('a@partner.example', config)).toBe(true)
    expect(domainAllowed('a@evil.example', config)).toBe(false)
    expect(domainAllowed('anyone@anywhere.example', ssoConfigFrom(base))).toBe(true)
  })
})

describe('SAML', () => {
  const base = {
    appUrl: 'https://transfer.example.com/',
    samlEnabled: 'true',
    samlEntryPoint: 'https://idp.example.com/sso',
    samlIdpCert: '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----'
  }

  it('is off until it is configured well enough to work', () => {
    expect(samlIsUsable(samlConfigFrom(base))).toBe(true)
    expect(samlIsUsable(samlConfigFrom({ ...base, samlIdpCert: '' }))).toBe(false)
    expect(samlIsUsable(samlConfigFrom({ ...base, samlEntryPoint: '' }))).toBe(false)
  })

  it('names itself by the instance\'s address unless told otherwise, and takes certificates in any shape', () => {
    const config = samlConfigFrom({ ...base, samlIdpCert: 'MIIB, -----BEGIN CERTIFICATE-----\nMIIC\n-----END CERTIFICATE-----' })
    expect(config.entityId).toBe('https://transfer.example.com')
    expect(config.idpCert).toEqual(['MIIB', 'MIIC'])
  })

  it('arms a key pasted with \\n escapes', () => {
    expect(pem('MIIE\\nAAAA', 'PRIVATE KEY')).toBe('-----BEGIN PRIVATE KEY-----\nMIIEAAAA\n-----END PRIVATE KEY-----')
    expect(pem('', 'PRIVATE KEY')).toBe('')
  })

  it('finds the address and the name under their usual SAML spellings', () => {
    const config = samlConfigFrom(base)
    const profile = profileFromAssertion({
      nameID: 'u-17',
      attributes: {
        'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress': 'Alex@Example.com',
        'http://schemas.microsoft.com/identity/claims/displayname': 'Alex Morgan'
      }
    }, config)
    expect(profile).toEqual({ subject: 'u-17', email: 'alex@example.com', name: 'Alex Morgan', isAdmin: false })
  })

  it('falls back to the name ID for the address when nothing else carries one', () => {
    expect(profileFromAssertion({ nameID: 'alex@example.com' }, samlConfigFrom(base))?.email).toBe('alex@example.com')
    expect(profileFromAssertion({ nameID: 'u-17' }, samlConfigFrom(base))).toBeNull()
  })
})
