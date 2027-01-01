import tailwindcss from '@tailwindcss/vite'
import pkg from './package.json'

// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  modules: [
    '@nuxt/eslint',
    '@nuxtjs/i18n',
    '@nuxtjs/mcp-toolkit',
    'motion-v/nuxt'
  ],

  devtools: {
    enabled: true
  },

  app: {
    head: {
      charset: 'utf-8',
      viewport: 'width=device-width, initial-scale=1',
      // The title template and the html lang attribute are set at runtime in
      // app.vue from runtimeConfig (NUXT_APP_NAME / NUXT_LANGUAGE), because
      // this config is evaluated at build time when those aren't available.
      // The values here are only static fallbacks.
      htmlAttrs: { lang: 'en' },
      meta: [
        { name: 'robots', content: 'noindex, nofollow' },
        { name: 'format-detection', content: 'telephone=no' }
      ],
      // Generated at runtime from NUXT_PUBLIC_COLOR_PRIMARY, so the tab icon
      // follows the instance's accent colour without a rebuild.
      // See server/routes/favicon.svg.get.ts.
      link: [
        { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }
      ]
    }
  },

  // The theme follows the operating system and cannot be overridden in the app —
  // there is no toggle anywhere in the UI. That is plain `prefers-color-scheme`
  // in the stylesheet, the way LokalBoards does it, rather than a colour-mode
  // module whose script has to run in <head> before the page can paint.
  css: ['~/assets/css/main.css'],

  // Every environment-specific value is read through runtimeConfig rather than
  // process.env at build time, which is the only way env variables reliably
  // reach a built Nuxt app. Public keys are exposed to the browser (the theme
  // colours have to be, to render), everything else stays server-side.
  //
  // The values written here are plain defaults and nothing else. Nuxt overrides
  // each key from its NUXT_* variable when the server starts, so none of them
  // may read process.env: this file runs during the build, and anything it reads
  // there is written into .output — a build on a machine with a filled-in .env
  // carried that machine's database and SMTP passwords inside the bundle. For the
  // same reason no default is a credential; an instance without its database or
  // mail settings fails to connect rather than trying a well-known password.
  runtimeConfig: {
    // Only keys whose environment variable actually carries the `PUBLIC_`
    // segment belong here. Nuxt maps `public.foo` to `NUXT_PUBLIC_FOO` and to
    // nothing else, so a public key fed from a plain `NUXT_FOO` is frozen at
    // whatever the build machine had — it looks configurable and is not. The app
    // name, the language, both upload limits, the default retention and the
    // timezone are therefore server-side keys, resolved during SSR and carried
    // to the browser by useSettings() (app/composables/useSettings.ts).
    public: {
      // The single accent colour. A full 50–950 ramp is derived from this hex at
      // runtime (see app/utils/colorScale.ts), so one variable themes the whole
      // app. Everything else is neutral by design.
      colorPrimary: '#CC0030',
      colorPrimaryDark: '#DE0F3B',
      // The neutral ramp (white → grey → black). Keep it desaturated; a hex with
      // chroma here would reintroduce a second colour.
      colorNeutral: '#71717A',
      colorNeutralDark: '#71717A',
      // Background image shown behind the composer, the download page and the
      // sign-in screen. Either a full URL or a path to something in public/.
      // A sender can override it per transfer; this is the instance default.
      backgroundImage: '',
      // Optional destination when the background is clicked — for crediting a
      // photographer, or pointing at your own site.
      backgroundLink: '',
      backgroundCredit: '',

      privacyUrl: '',
      imprintUrl: ''
    },

    appName: 'LokalTransfer',
    language: 'en',
    appUrl: 'http://localhost:3000',
    // Which client address the rate limits count by. Empty or "auto":
    // X-Forwarded-For is believed (one proxy, read from the right) only when the
    // connection comes from loopback or a private network — a reverse proxy on
    // the same host or Docker network. "true": always one proxy. A number: that
    // many proxies in a chain (2 for Cloudflare in front of nginx). "false":
    // never; for an instance with nothing in front of it. As in LokalBoards.
    // See server/utils/clientIp.ts.
    trustProxy: '',
    // Instants are stored and compared in UTC; this is only the zone dates are
    // rendered in for people (expiry dates in mail and in the UI).
    timezone: 'Europe/Berlin',
    // How many days a member login session stays valid.
    sessionMaxAgeDays: '7',
    // Guest sessions are deliberately short: a magic link is a one-off errand,
    // not a standing login.
    guestSessionMaxAgeHours: '12',
    magicLinkMaxAgeMinutes: '30',
    // --- Single sign-on (OpenID Connect and SAML 2.0) -----------------------
    // Off unless a provider is configured well enough to use. Named providers
    // beyond these (NUXT_SSO_PROVIDERS=acme,partner with NUXT_SSO_ACME_ISSUER and
    // so on) are read from the environment when somebody signs in, since their
    // names are not known here. As in LokalBoards; see server/utils/sso.ts,
    // saml.ts and ssoProviders.ts, and the Single sign-on page of the docs.
    ssoEnabled: '',
    ssoLabel: '',
    ssoIssuer: '',
    ssoClientId: '',
    ssoClientSecret: '',
    ssoScopes: '',
    // "auto" creates a team member's account on first sign-in; "existing" only
    // lets in people an administrator has already added.
    ssoProvision: '',
    ssoAllowedDomains: '',
    ssoAdminClaim: '',
    ssoAdminValue: '',
    ssoClaimSubject: '',
    ssoClaimEmail: '',
    ssoClaimName: '',
    ssoAuthorizationUrl: '',
    ssoTokenUrl: '',
    ssoUserinfoUrl: '',
    ssoDomains: '',
    ssoProviders: '',
    samlEnabled: '',
    samlLabel: '',
    samlEntryPoint: '',
    samlIdpCert: '',
    samlIdpIssuer: '',
    samlEntityId: '',
    samlIdentifierFormat: '',
    samlSignatureAlgorithm: '',
    samlClockSkewSeconds: '',
    samlDisableRequestedAuthnContext: '',
    samlWantResponseSigned: '',
    samlAttributeSubject: '',
    samlAttributeEmail: '',
    samlAttributeName: '',
    samlAdminAttribute: '',
    samlAdminValue: '',
    samlProvision: '',
    samlAllowedDomains: '',
    samlDomains: '',
    samlProviders: '',
    samlDecryptionKey: '',
    samlDecryptionCert: '',
    samlAllowIdpInitiated: '',

    // "true" asks every member for a code by e-mail after the password, from
    // their next sign-in on. Members can also switch it on for themselves, and
    // an administrator can require it of one account. Needs a mail server.
    // See server/utils/twoFactor.ts.
    requireTwoFactor: '',

    // First-run administrator. Because there is no public signup, an instance
    // with no admin can't create one through the UI — so these seed one at
    // startup when none exists. Only ever used when the instance has no
    // administrator at all; an existing account's password is never touched.
    // See server/plugins/1.bootstrap-admin.ts.
    adminEmail: '',
    adminPassword: '',
    adminName: 'Administrator',

    // Where uploaded files live. Deliberately outside public/ so nothing is
    // reachable without going through the token check in the download handler.
    storagePath: './storage',
    maxFileSizeMb: '2048',
    maxFilesPerTransfer: '50',
    defaultRetentionDays: '14',
    // Drafts are transfers whose upload was started but never sent. They are
    // swept after this many hours so abandoned uploads don't fill the disk.
    draftMaxAgeHours: '24',
    // How long before a transfer lapses its sender gets a one-off warning that
    // the files are about to be deleted. "0" switches the warning off. The
    // warning is skipped for any transfer whose whole life is shorter than this,
    // since a warning that arrives with the transfer itself is just noise.
    expiryWarningHours: '24',

    mysqlHost: 'localhost',
    mysqlDatabase: 'lokaltransfer',
    mysqlUser: '',
    mysqlPassword: '',
    mysqlSsl: '',
    mysqlSslRejectUnauthorized: '',

    emailHost: '',
    emailPort: '465',
    emailSecure: 'true',
    emailUser: '',
    emailPass: '',
    emailFrom: '',
    // Set to "json" to render mail without sending it — used by the test suite,
    // and useful for trying the app out before SMTP is configured. Anything else
    // means real delivery.
    emailTransport: ''
  },

  // The icons have to be built into the server bundle rather than loaded beside
  // it. The bundle carries its own copy of Vue, and an icon from @lucide/vue
  // asks Vue for its shared defaults (`inject`) while it renders — left
  // external, it asked the *other* copy, the one in node_modules, which knows of
  // no component being rendered. Every page with an icon then failed on the
  // server with "useLucideProps(...) is undefined".
  build: {
    transpile: ['@lucide/vue']
  },

  compatibilityDate: '2026-06-30',

  nitro: {
    experimental: {
      tasks: true,
      // Required by `useEvent()`, which the MCP tools use to reach the request —
      // a tool handler is called by the MCP server, not by Nitro, so the event
      // can't be passed down as an argument the way a route handler gets it.
      asyncContext: true
    },
    scheduledTasks: {
      // Delete expired transfers (files + rows) and sweep abandoned drafts.
      '*/15 * * * *': ['cleanup']
    }
  },

  // Tailwind through its own Vite plugin, which is all a component library was
  // doing for us here.
  vite: {
    plugins: [tailwindcss()]
  },

  eslint: {
    config: {
      stylistic: {
        commaDangle: 'never',
        braceStyle: '1tbs'
      }
    }
  },

  i18n: {
    // All ten locales are bundled and the active one is chosen at runtime from
    // NUXT_LANGUAGE (see app/plugins/i18n-locale.ts), because this config is
    // evaluated at build time when the env variable isn't available yet.
    // "no_prefix" keeps URLs clean — download links must not carry a locale.
    // The same ten as LokalBoards, in the same order. Plural rules for the
    // three Slavic ones live in i18n/i18n.config.ts.
    strategy: 'no_prefix',
    defaultLocale: 'en',
    detectBrowserLanguage: false,
    locales: [
      { code: 'en', file: 'en.json' },
      { code: 'de', file: 'de.json' },
      { code: 'fr', file: 'fr.json' },
      { code: 'es', file: 'es.json' },
      { code: 'it', file: 'it.json' },
      { code: 'nl', file: 'nl.json' },
      { code: 'pl', file: 'pl.json' },
      { code: 'uk', file: 'uk.json' },
      { code: 'pt', file: 'pt.json' },
      { code: 'cs', file: 'cs.json' }
    ]
  },

  // The MCP server, mounted at /mcp, letting an agent send transfers on someone's
  // behalf.
  //
  // Always built in rather than gated on an env flag: `enabled` is read at build
  // time, so a flag here would do nothing for a self-hoster running a prebuilt
  // image — exactly the case it would be meant for. The endpoint carries no
  // authority of its own; every call needs a valid API key, the same credential
  // the REST API takes, and an instance that issues no keys exposes nothing.
  mcp: {
    name: process.env.NUXT_APP_NAME || 'LokalTransfer',
    // Read from package.json rather than written out again here. LokalBoards
    // carried a second copy of this number and it sat two releases behind, so
    // every MCP client saw the wrong version — one place for it, from the start.
    version: pkg.version
  }
})
