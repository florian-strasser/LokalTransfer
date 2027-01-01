import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'
import type { RowDataPacket } from 'mysql2'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { setup, url } from '@nuxt/test-utils/e2e'
import { setupDatabase } from '../../app/lib/databaseSetup'
import { hashToken } from '../../server/utils/auth'
import { TEST_APP_URL, testServerEnv } from '../setup/testConfig'
import { createTestSession, createTestUser, migrateTestDatabase, resetState, type TestUser } from '../setup/db'
import { startMailServer } from '../support/mailServer'
// @ts-expect-error — plain JavaScript test fixtures, shared in shape with LokalBoards'.
import { startFakeIdp } from '../support/fake-oidc.mjs'
// @ts-expect-error — as above.
import { buildResponse, makeKeyPair, signAssertion } from '../support/fake-saml.mjs'

// Every way a member signs in besides the plain password: with a code by e-mail
// after it, through an OpenID Connect provider, and through a SAML one. Real
// requests against a real server; the providers are small fakes that sign and
// check what real ones would (test/support).

const SAML_ISSUER = 'https://fake-idp.test/metadata'
const keys = makeKeyPair()
const mail = await startMailServer()
const oidc = await startFakeIdp({
  clientId: 'lt-client',
  clientSecret: 'lt-secret',
  user: { sub: 'oidc-1', email: 'sso-person@example.test', name: 'SSO Person' }
})
// A second provider, named, that only lets in people who already have an
// account — and that claims a domain, for the routing on the sign-in page.
const strict = await startFakeIdp({
  clientId: 'strict-client',
  clientSecret: 'strict-secret',
  user: { sub: 'strict-1', email: 'stranger@strict.test', name: 'Stranger' }
})

await setup({
  rootDir: fileURLToPath(new URL('../..', import.meta.url)),
  server: true,
  build: true,
  env: {
    ...testServerEnv,
    ...mail.env,
    NUXT_SSO_ENABLED: 'true',
    NUXT_SSO_ISSUER: oidc.issuer,
    NUXT_SSO_CLIENT_ID: 'lt-client',
    NUXT_SSO_CLIENT_SECRET: 'lt-secret',
    NUXT_SSO_LABEL: 'Sign in with Example',
    NUXT_SSO_PROVIDERS: 'strict',
    NUXT_SSO_STRICT_ISSUER: strict.issuer,
    NUXT_SSO_STRICT_CLIENT_ID: 'strict-client',
    NUXT_SSO_STRICT_CLIENT_SECRET: 'strict-secret',
    NUXT_SSO_STRICT_LABEL: 'Strict Ltd',
    NUXT_SSO_STRICT_PROVISION: 'existing',
    NUXT_SSO_STRICT_DOMAINS: 'strict.test',
    NUXT_SAML_ENABLED: 'true',
    NUXT_SAML_ENTRY_POINT: 'https://fake-idp.test/sso',
    NUXT_SAML_IDP_CERT: keys.certificate,
    NUXT_SAML_IDP_ISSUER: SAML_ISSUER,
    NUXT_SAML_LABEL: 'University'
  }
})

afterAll(async () => {
  await oidc.stop()
  await strict.stop()
  await mail.stop()
  keys.cleanup()
})

const db = () => setupDatabase()

/** `name=value` pairs from a response's Set-Cookie headers, ready to send back. */
function cookiesOf(response: Response): Record<string, string> {
  return Object.fromEntries(response.headers.getSetCookie().map((cookie) => {
    const [pair] = cookie.split(';')
    const at = pair!.indexOf('=')
    return [pair!.slice(0, at), pair!.slice(at + 1)]
  }))
}
const cookieHeader = (cookies: Record<string, string>) =>
  Object.entries(cookies).map(([name, value]) => `${name}=${value}`).join('; ')

async function sessionOf(cookie: string) {
  const response = await fetch(url('/api/auth/get-session'), { headers: { cookie } })
  return response.status === 200 ? (await response.json()).data?.user : null
}

beforeAll(async () => {
  await migrateTestDatabase()
})

beforeEach(async () => {
  await resetState()
})

describe('two-factor sign-in', () => {
  async function signIn(user: TestUser) {
    const response = await fetch(url('/api/auth/sign-in'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: user.email, password: user.password })
    })
    return { response, body: await response.json(), cookies: cookiesOf(response) }
  }

  async function verify(cookies: Record<string, string>, code: string) {
    const response = await fetch(url('/api/auth/two-factor/verify'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'cookie': cookieHeader(cookies) },
      body: JSON.stringify({ code })
    })
    return { status: response.status, body: await response.json(), cookies: cookiesOf(response) }
  }

  it('asks an account that requires it for the code, and only the code starts the session', async () => {
    const member = await createTestUser()
    await db().execute('UPDATE `user` SET `twoFactorRequired` = 1 WHERE `id` = ?', [member.id])

    const first = await signIn(member)
    expect(first.response.status).toBe(200)
    expect(first.body.data).toEqual({ twoFactor: true })
    // The right password alone is no session.
    expect(first.cookies.session_token).toBeUndefined()
    expect(first.cookies.two_factor).toBeTruthy()

    const code = mail.codeFor(member.email)
    const wrongCode = String((Number(code) + 1) % 1_000_000).padStart(6, '0')

    const wrong = await verify(first.cookies, wrongCode)
    expect(wrong.status).toBe(400)
    expect(wrong.body).toMatchObject({ error: 'TWO_FACTOR_WRONG_CODE', attemptsLeft: 4 })

    const right = await verify(first.cookies, `${code.slice(0, 3)} ${code.slice(3)}`)
    expect(right.status).toBe(200)
    expect(await sessionOf(`session_token=${right.cookies.session_token}`)).toMatchObject({ email: member.email })

    // Spent.
    expect((await verify(first.cookies, code)).body.error).toBe('TWO_FACTOR_EXPIRED')
  })

  it('leaves an account without it alone', async () => {
    const member = await createTestUser()
    const { body, cookies } = await signIn(member)
    expect(body.data.success).toBe(true)
    expect(cookies.session_token).toBeTruthy()
  })

  it('is switched on by its owner with a code, and asked for from then on', async () => {
    const member = await createTestUser()
    const session = `session_token=${(await signIn(member)).cookies.session_token}`
    const change = (body: object) => fetch(url('/api/auth/two-factor/change'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'cookie': session },
      body: JSON.stringify(body)
    }).then(async r => ({ status: r.status, body: await r.json() }))

    expect((await change({ on: true })).body.data).toEqual({ sent: true })
    const code = mail.codeFor(member.email)
    expect((await change({ on: true, code: '000000' === code ? '000001' : '000000' })).body.error).toBe('TWO_FACTOR_WRONG_CODE')
    expect((await change({ on: true, code })).body.data).toEqual({ own: true })

    const status = await fetch(url('/api/auth/two-factor/status'), { headers: { cookie: session } }).then(r => r.json())
    expect(status.data).toMatchObject({ own: true, enabled: true, available: true, hasPassword: true })

    expect((await signIn(member)).body.data).toEqual({ twoFactor: true })
  })

  it('can be required of an account by an administrator, members only', async () => {
    const admin = await createTestUser({ role: 'admin' })
    const member = await createTestUser()
    const guest = await createTestUser({ type: 'guest' })
    const session = `session_token=${(await signIn(admin)).cookies.session_token}`
    const patch = (id: string) => fetch(url(`/api/admin/users/${id}`), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'cookie': session },
      body: JSON.stringify({ twoFactorRequired: true })
    })

    expect((await patch(member.id)).status).toBe(200)
    expect((await signIn(member)).body.data).toEqual({ twoFactor: true })

    const refused = await patch(guest.id)
    expect(refused.status).toBe(400)
    expect((await refused.json()).error).toBe('TWO_FACTOR_MEMBERS_ONLY')
  })
})

describe('sessions', () => {
  const tokensOf = async (userId: string) => {
    const [rows] = await db().execute<RowDataPacket[]>('SELECT `token` FROM `session` WHERE `userId` = ?', [userId])
    return rows.map(row => String(row.token))
  }
  const post = (path: string, cookie: string, body: object = {}) => fetch(url(path), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify(body)
  })

  it('are stored hashed, and the hash does not sign anybody in', async () => {
    const member = await createTestUser()
    const token = cookiesOf(await post('/api/auth/sign-in', '', { email: member.email, password: member.password })).session_token!
    expect(await sessionOf(`session_token=${token}`)).toMatchObject({ email: member.email })

    const stored = await tokensOf(member.id)
    expect(stored).toEqual([hashToken(token)])
    expect(await sessionOf(`session_token=${stored[0]}`)).toBeNull()
  })

  it('end at sign-out, that one only', async () => {
    const member = await createTestUser()
    const [here, elsewhere] = [await createTestSession(member.id), await createTestSession(member.id)]
    expect((await post('/api/auth/sign-out', here)).status).toBe(200)
    expect(await sessionOf(here)).toBeNull()
    expect(await sessionOf(elsewhere)).toMatchObject({ id: member.id })
  })

  it('end everywhere else when the password is changed, and go on here', async () => {
    const member = await createTestUser()
    const [here, elsewhere] = [await createTestSession(member.id), await createTestSession(member.id)]
    const changed = await post('/api/auth/update-password', here, {
      currentPassword: member.password,
      newPassword: 'BrandNewPassword99'
    })
    expect(changed.status).toBe(200)
    expect(await sessionOf(here)).toMatchObject({ id: member.id })
    expect(await sessionOf(elsewhere)).toBeNull()
  })
})

describe('OpenID Connect', () => {
  /** Click the button, sign in at the provider, come back: the three redirects. */
  async function viaProvider(provider = 'sso') {
    const start = await fetch(url(`/api/auth/sso/start?provider=${provider}`), { redirect: 'manual' })
    expect(start.status).toBe(302)
    const cookies = cookiesOf(start)

    const atProvider = await fetch(start.headers.get('location')!, { redirect: 'manual' })
    expect(atProvider.status).toBe(302)
    const back = new URL(atProvider.headers.get('location')!)
    // The provider sends the browser to the address registered with it.
    expect(back.origin + back.pathname).toBe(`${TEST_APP_URL}/api/auth/sso/callback`)

    const callback = await fetch(url(`/api/auth/sso/callback${back.search}`), {
      redirect: 'manual',
      headers: { cookie: cookieHeader(cookies) }
    })
    return { location: callback.headers.get('location'), cookies: cookiesOf(callback) }
  }

  it('offers its buttons on the sign-in page, without saying who is behind them', async () => {
    const config = await fetch(url('/api/auth/sso/config')).then(r => r.json())
    expect(config.data.providers.map((p: { label: string }) => p.label).sort())
      .toEqual(['Sign in with Example', 'Strict Ltd', 'University'])
    expect(JSON.stringify(config)).not.toContain('lt-secret')
    expect(JSON.stringify(config)).not.toContain(oidc.issuer)
    expect(config.data.routing).toBe(true)

    const routed = await fetch(url('/api/auth/sso/route?email=someone@team.strict.test')).then(r => r.json())
    expect(routed.data.provider.label).toBe('Strict Ltd')
    const none = await fetch(url('/api/auth/sso/route?email=someone@elsewhere.test')).then(r => r.json())
    expect(none.data.provider).toBeNull()
  })

  it('makes a team member\'s account on first sign-in, and finds it again after', async () => {
    const first = await viaProvider()
    expect(first.location).toBe('/dashboard')
    const user = await sessionOf(`session_token=${first.cookies.session_token}`)
    expect(user).toMatchObject({ email: 'sso-person@example.test', name: 'SSO Person', type: 'member', role: 'user' })

    const again = await viaProvider()
    expect((await sessionOf(`session_token=${again.cookies.session_token}`)).id).toBe(user.id)
    const [users] = await db().execute<RowDataPacket[]>('SELECT COUNT(*) AS c FROM `user`')
    expect(Number(users[0]!.c)).toBe(1)
  })

  it('joins an account that already has the address instead of making a second', async () => {
    const existing = await createTestUser({ email: 'sso-person@example.test' })
    const { cookies } = await viaProvider()
    expect((await sessionOf(`session_token=${cookies.session_token}`)).id).toBe(existing.id)
    const [links] = await db().execute<RowDataPacket[]>(
      'SELECT `providerId`, `accountId` FROM `account` WHERE `userId` = ? ORDER BY `providerId`',
      [existing.id]
    )
    expect(links.map(l => l.providerId)).toEqual(['local', 'sso'])
  })

  it('keeps a deactivated account out', async () => {
    const existing = await createTestUser({ email: 'sso-person@example.test' })
    await db().execute('UPDATE `user` SET `banned` = 1 WHERE `id` = ?', [existing.id])
    const { location, cookies } = await viaProvider()
    expect(location).toBe('/?sso_error=account_disabled')
    expect(cookies.session_token).toBeUndefined()
  })

  it('lets a provider set to "existing" in only for people who have an account', async () => {
    expect((await viaProvider('strict')).location).toBe('/?sso_error=no_account')

    await createTestUser({ email: 'stranger@strict.test' })
    expect((await viaProvider('strict')).location).toBe('/dashboard')
  })

  it('refuses a callback that is not this browser\'s sign-in', async () => {
    const start = await fetch(url('/api/auth/sso/start'), { redirect: 'manual' })
    const atProvider = await fetch(start.headers.get('location')!, { redirect: 'manual' })
    const back = new URL(atProvider.headers.get('location')!)
    // Somebody else's callback, without this browser's cookies.
    const callback = await fetch(url(`/api/auth/sso/callback${back.search}`), {
      redirect: 'manual',
      headers: { cookie: `sso_provider=sso; sso_state=not-the-one` }
    })
    expect(callback.headers.get('location')).toBe('/?sso_error=state_mismatch')
  })
})

describe('SAML', () => {
  const ACS = `${TEST_APP_URL}/api/auth/saml/acs`

  /** Start a sign-in here and read the id of the request it sent. */
  async function startSignIn(): Promise<string> {
    const start = await fetch(url('/api/auth/saml/start'), { redirect: 'manual' })
    expect(start.status).toBe(302)
    const request = new URL(start.headers.get('location')!).searchParams.get('SAMLRequest')!
    const xml = zlib.inflateRawSync(Buffer.from(request, 'base64')).toString('utf8')
    return xml.match(/\bID="([^"]+)"/)![1]!
  }

  function signedResponse(inResponseTo: string | null, options: { corrupt?: boolean } = {}) {
    const { response, assertionId } = buildResponse({
      issuer: SAML_ISSUER,
      audience: TEST_APP_URL,
      recipient: ACS,
      inResponseTo,
      nameId: 'alex@example.test',
      attributes: { displayName: 'Alex Morgan' }
    })
    const signed = signAssertion(response, assertionId, keys.privateKey, { corruptAfterSigning: options.corrupt })
    return Buffer.from(signed, 'utf8').toString('base64')
  }

  async function post(samlResponse: string) {
    const response = await fetch(url('/api/auth/saml/acs'), {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ SAMLResponse: samlResponse, RelayState: '/dashboard' }).toString()
    })
    return { location: response.headers.get('location'), cookies: cookiesOf(response) }
  }

  it('signs in with a signed answer to its own request, once', async () => {
    const answer = signedResponse(await startSignIn())
    const first = await post(answer)
    expect(first.location).toBe('/dashboard')
    expect(await sessionOf(`session_token=${first.cookies.session_token}`))
      .toMatchObject({ email: 'alex@example.test', name: 'Alex Morgan', type: 'member' })

    // Posted again by anybody who saw it: refused.
    const replay = await post(answer)
    expect(replay.location).toMatch(/^\/\?sso_error=/)
    expect(replay.cookies.session_token).toBeUndefined()
  })

  it('refuses an assertion changed after it was signed', async () => {
    const { location, cookies } = await post(signedResponse(await startSignIn(), { corrupt: true }))
    expect(location).toBe('/?sso_error=assertion_invalid')
    expect(cookies.session_token).toBeUndefined()
  })

  it('refuses a sign-in started at the provider unless that is switched on', async () => {
    const { location } = await post(signedResponse(null))
    expect(location).toBe('/?sso_error=idp_initiated_disabled')
  })

  it('publishes its metadata for the provider to configure itself from', async () => {
    const response = await fetch(url('/api/auth/saml/metadata'))
    expect(response.headers.get('content-type')).toContain('samlmetadata+xml')
    const xml = await response.text()
    expect(xml).toContain(`entityID="${TEST_APP_URL}"`)
    expect(xml).toContain(ACS)
  })
})
