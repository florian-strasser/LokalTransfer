# Changelog

## v0.5.0

### New features

- **An e-mail when your files have been downloaded.** At the first download the
  sender gets one mail saying when, and whether it was the zip or which file.
  On by default, and switched off per transfer under the share options; later
  downloads are not mailed, the dashboard counts them. A guest is always told
  when the team member they sent files to fetches them. Your own downloads,
  signed in as the sender, send nothing.
- **Download limits.** Each file of a transfer can be downloaded once, or a
  handful of times, alone or inside the zip. The download page says how many
  downloads each file has left; when every file has used them, the link stops
  working, and a day later the transfer is deleted from the server. Your own
  downloads don't count. The REST API and the MCP server take `maxDownloads`
  and `notifyOnDownload` as well.
- **Two-factor sign-in, by e-mail.** After the password, a six-digit code goes
  to the member's address and has to be typed in too. A member switches it on
  under **Account**, an administrator can require it of one account under
  **Users**, and `NUXT_REQUIRE_TWO_FACTOR=true` requires it of every team
  member. A code works for ten minutes, once, five tries, and only in the
  browser the password was typed in; wrong codes count against the sign-in rate
  limit. Codes are kept as scrypt hashes, slow on purpose: a fast hash of six
  digits is searched in under a second. Guests, whose sign-in link already goes
  to their mailbox, single sign-on and API keys are not asked for one. As in
  LokalBoards.
- **Single sign-on** through your own identity provider: OpenID Connect (Entra
  ID, Google Workspace, Okta, Keycloak, Authentik, Auth0 …) and SAML 2.0, one
  provider or several, with a button each on the sign-in page and the right one
  offered first by the address being typed. A team member's account is made on
  first sign-in (`NUXT_SSO_PROVISION=existing` keeps that to people already
  added), an existing account with the same address is joined, a deactivated
  one stays out, and an administrator role can come from a directory group.
  Taken over from LokalBoards, with a fix it has had since v0.46.1 as well: a
  SAML attribute named by a URL or an OID — Microsoft's
  `…/claims/emailaddress`, `urn:oid:0.9.2342.19200300.100.1.3` — is found, and
  its dots are not read as a path.

### Security

- **Sign-ins and mailed links are stored as hashes.** The tokens of signed-in
  sessions, password-reset links and guests' sign-in links were kept as they
  were, so a copy of the database, a backup for instance, was a way into every
  account signed in at the time. API keys have always been kept as a hash; these
  are now too, the ones already there included. Nobody has to sign in again, and
  a link mailed before the update still works. As in LokalBoards.
- **Vue I18n 11.4.29**, for two advisories on how it cleans HTML in
  translations and their parameters. Both are about options LokalTransfer does
  not set, and it renders no translation as HTML.
- **The MySQL driver, `mysql2`, is at 3.27.0.** Before 3.24.7 it quoted values
  wrongly for a MySQL server running with `NO_BACKSLASH_ESCAPES` in its
  `sql_mode`, so text somebody typed could become part of a query. LokalTransfer
  was not open to it: it sends values apart from the query, as prepared
  statements. The newer driver refuses to log in without TLS to a MySQL that has
  just started, which the Docker image's built-in database always has.
  LokalTransfer allows it, as before; a database reached over a network others
  could tamper with needs `NUXT_MYSQL_SSL=true`.
- **`minimatch` 11.0.31**, inside the zip builder, which is never handed a
  pattern.
- **Vite 8.3.8**, for a remote code execution on a development server reachable
  from the network, and fixed releases of `node-forge`, `tar`, `ws`, `hono`,
  `glob` (15), `semver` and, for the documentation site, `parse5` (8). They take
  part in building LokalTransfer and are not in what you run.

### Documentation

- **A changelog page** on lokaltransfer.com, in the menu and the footer, where
  the link to Docker Hub was. It renders this file, so the two cannot disagree.
- **Pages about single sign-on and two-factor sign-in.** The pages after Users
  moved two places down the menu; their addresses are the same. The page about
  passwords, galleries and backgrounds is called *Share options* now and
  describes download limits and the download notice too.

## v0.4.3

### Security

Findings from an external audit, all fixed.

- **The rate limits can no longer be dodged with a made-up address.** Sign-ins,
  magic links, password resets and downloads were counted by the first entry of
  `X-Forwarded-For` — the part a client writes itself — so a new address per
  request meant a new budget per request. The header is now only believed from a
  proxy on the same host or network, and read from the right, where the proxy
  appended what it saw. `NUXT_TRUST_PROXY` covers a CDN in front of the proxy
  (`2`) or nothing in front of the app (`false`), as in LokalBoards.

- **Builds no longer carry the build machine's passwords.** `nuxt.config.ts`
  read every setting from the environment while building, so a build on a
  machine with a filled-in `.env` had its database and SMTP passwords inside
  `.output`. It now reads nothing; settings come from the environment when the
  server starts. The published Docker image was never affected — `.env` stays
  out of it.

- **No built-in database password or mail server.** An instance started without
  them tried `root` / `root1234` and a placeholder SMTP login. Now a database
  without a password is tried without one, and logged; without
  `NUXT_EMAIL_HOST`, mail fails with a message that names the setting.

- **Security headers on every response, a Content-Security-Policy on every
  page.** Scripts run only from the instance and with a fresh nonce per page,
  the app cannot be shown in another site's frame, other sites are sent no
  Referer, and an `https://` instance announces HSTS. The one external host a
  page may load from is the background image's.

- **Fixed releases** of `tar` (8), `cross-spawn`, `ws`, `hono`, `minimatch`,
  `glob`, `terser`, `node-forge` and `fast-xml-parser`. Only `minimatch` ships
  with the server, inside the zip builder, which is never handed a pattern; the
  rest are build and development tools.

## v0.4.2

### Security

- **The image runs Node 22.23.5**, from this week's Node security release. It
  updates Node's HTTP parser, which every LokalTransfer server uses, and fixes a
  flaw that could leak another connection's memory into a response — that one
  only where Node terminates TLS itself (`NITRO_SSL_CERT`) rather than a reverse
  proxy. The many HTTP/2 fixes in the release do not concern LokalTransfer,
  which serves HTTP/1.1. Running from source? Use Node 22.23.5 or later.

- **A file name can no longer reach outside the folder a zip is extracted
  into.** The API took a file's name as free text and used it unchanged as the
  name of the file in the zip a recipient downloads, so a name like
  `docs/../../.bashrc` would be written outside the chosen folder by an unzip
  tool that does not guard against it — and guests can send files to the team.
  Names are now reduced to the name alone when a file is uploaded, and again when
  the zip is built, which covers names stored before this release.

- **Nuxt 4.6.4**, for advisories on route rules, server islands, `javascript:`
  links and its development server; **vue-i18n 11.4.18**, for a cross-site
  scripting issue in parameter escaping; **nodemailer 10.5.0**, for three ways a
  crafted address could be parsed wrongly; **zod 4.6.7**; and **undici 8.12.4**,
  among others a TLS certificate validation bypass.

- **Further fixed releases** of `node-forge`, `body-parser`, `@hono/node-server`,
  `seroval`, `serialize-javascript`, `ip-address`, `fast-uri`, `qs`,
  `fast-xml-parser` and `happy-dom`, and `glob` 14 and `minimatch` 11 for every
  package still on an older line, as in LokalBoards. ESLint's import plugin
  needed its 4.18 release for minimatch 11, which `@nuxt/eslint` 1.17 brings.

- **The documentation site runs zod 4**, as LokalBoards' does: its content
  module still asks for zod 3, which has no fixed release, and is given 4 by an
  override.

## v0.4.1

### Security

- **The image runs Node 22.23.4.** It was still on 22.17.0, from June 2025, so
  besides this week's Node security release it had missed the ones on the 22
  line before it. Of this week's fixes, the two that concern LokalTransfer are
  about how a TLS certificate is matched to the host it was meant for: they
  apply to the connections the server opens itself, to the mail server and —
  with `NUXT_MYSQL_SSL` — to the database. The release also takes a compromised
  certificate authority out of Node's own list. The most severe one, in Node's
  Brotli decoder, is not reachable here: the server makes no requests of its own
  and decodes no Brotli. It is fixed with the rest all the same.

  Updating the image is all it takes; nothing in the app changes, and every test
  passes on 22.23.4. Running from source or on a managed host? Use Node 22.23.4
  or later — the documented requirement said Node 20, which no longer receives
  security releases at all.

- **Toolchain updates:** Vite 8.3.5 (several advisories on its development
  server), `launch-editor` 2.14.2, `hono` 4.13.13 and Vitest 4.1.12. None of
  them is in what ships.

- **`simple-git` is gone.** Its four advisories, two of them critical, could not
  be fixed in place: only its 4.x line has the fixes, and the Nuxt DevTools that
  brought it could not load that. DevTools 3.4.3 no longer uses it at all, and is
  inside the range Nuxt already asks for.

- **What is left in `pnpm audit` is `braces` and `node-forge`,** both still
  without a fixed release, both only in the build toolchain.

## v0.4.0

### New features

- **Resumable uploads.** Files now go up in 16 MB pieces, and the server keeps
  every byte that reaches it. When the connection drops, the file's row says so
  and the upload carries on by itself from the last byte that arrived, trying
  for about a minute; if it is still down after that, pressing "Send" again
  picks up where it stopped instead of starting a multi-gigabyte upload over.
  The pieces are an API of their own (`POST`, `PATCH`, `GET` and `DELETE` on
  `/api/transfers/:id/uploads`), documented beside the single-request upload,
  which stays as it was. A transfer cannot be sent while one of its files is
  still arriving (`409 UPLOADS_INCOMPLETE`).

### Improvements

- **Copy buttons say when copying did not work.** A browser that refused the
  clipboard used to leave the button looking as if nothing had happened, and on
  an instance reached over plain http the button did nothing at all. Copying
  now falls back to the older selection-based way, and tells you to copy by hand
  if that fails too.

- **A file that can no longer be read is named as such.** A file renamed, moved
  or changed after it was added to a transfer cannot be uploaded by the browser;
  that used to surface as a generic upload failure.

- **Icons come from `@lucide/vue`**, the successor to the now-deprecated
  `lucide-vue-next`. Nothing looks different.

- **A reverse proxy needs room for one piece, not one file.** With the web
  interface sending 16 MB pieces, a body limit of 32 MB is enough for it; only
  scripts that upload whole files in one request still need it as large as the
  file.

### Fixes

- **Uploads that take longer than five minutes no longer break off.** Node
  allows five minutes for a whole request, and nothing had lifted that for
  uploads — so on a connection too slow to deliver a file in that time, the
  upload was cut off however healthy the connection, and the browser reported
  it as a lost network connection. An upload may now take as long as it needs;
  one that delivers nothing for two minutes is dropped instead, and its
  half-written file with it.

- **A retry after a failed upload no longer sends an incomplete transfer.**
  When one file of several failed and "Send" was pressed again, the files that
  had already gone up were left behind in the first attempt's draft: the second
  attempt reported success and the recipient got only the files that had failed
  the first time. A retry now carries on with the same draft, and starts over
  cleanly if the transfer's details or file list were changed in between.

- **Icons above centred text sit in the middle again.** Since v0.3.0 the tick
  on the "transfer sent" card, the upload and image icons in the dropzones, and
  the lock and broken-link icons on the download and magic-link pages had been
  stuck at the left edge. The "available until" line on the sent card is centred
  with the rest of it.

### Security

- **Vue 3.5.43**, for a cross-site scripting issue in the server renderer.

- **devalue 5.9.4 and seroval 1.6.9**, which serialise the data a page is
  rendered with: eight advisories between them, one critical.

- **proxy-addr 2.0.8 and the MCP SDK 1.32.1**, behind the MCP endpoint: an IP
  spoofing issue and an OAuth client issue.

- **shell-quote, source-map-js and postcss-selector-parser** raised to their
  fixed releases.

- Six advisories stay open because no fixed release exists yet that the project
  can install: `braces` and `node-forge` have none published, and `simple-git`
  is only fixed in 4.x, which the current Nuxt DevTools cannot load. All three
  are build and development tooling; none is part of the built server.

## v0.3.1

### Security

- **Nodemailer 10.** The mail library moves from 9.1.1 to 10.0.13, which clears
  five advisories — two of them denial-of-service issues in its address parser.
  Its one breaking change is requiring Node.js 20, which LokalTransfer already
  does.

- **undici 8.11.2**, reached through Nuxt: eleven advisories, among them a TLS
  certificate validation bypass, a cache poisoning issue and several ways to
  crash the process over a WebSocket.

- **ip-address 10.7.2**, reached through the MCP server's rate limiter: four
  advisories about how addresses are classified and compared, including the
  unrecognised NAT64 local-use range.

- **brace-expansion, js-yaml and fast-uri** raised to their fixed releases, for
  eight further advisories between them.

## v0.3.0

### Improvements

- **Pages load faster: Nuxt UI is gone.** The interface is built from its own
  small components now, the way LokalBoards is — form fields, buttons, tabs,
  the recipient picker, toasts and tooltips — styled with plain Tailwind and
  icons from `lucide-vue-next`. The browser downloads 37% less JavaScript and
  69% less CSS; on the sign-in page, measured on a throttled phone profile, the
  largest paint arrives in 4.2 s instead of 6.8 s and the page weighs 523 KiB
  instead of 906 KiB. Colours, `NUXT_PUBLIC_COLOR_*` and the dark theme work as
  before; the theme now follows the system through the stylesheet alone, with
  no script in the page head. Inter is self-hosted from two files, as in
  LokalBoards.

- **Text fields use the page's own 16px**, which also stops iOS zooming the
  whole page in when one is tapped.

- **Ukrainian is set in Inter too.** Its letters used to fall back to the
  system font; an instance running in Ukrainian now loads Inter's Cyrillic file
  (18 KiB), and an instance in any other language never requests it.

- **New screenshots** in the README, on the documentation site and in its link
  preview, showing the interface as it looks now.

- **A wipe between pages on the documentation site.** Moving from one page to
  another sweeps a curtain in the brand red across the screen, and the new page
  is put in place behind it.

### Fixes

- **A guest who reloaded the upload page found nobody to send to.** The list of
  team members was fetched without the guest's session while the page was
  rendered on the server, so it came back empty unless the page had been
  reached by navigating inside the app.

## v0.2.2

### New features

- **A default background per member.** Set once under *Account*, it goes behind
  the download page of every transfer the member sends — from the web
  interface, the REST API and the MCP server — unless they pick another image
  for one or remove it in the composer. The compose page shows it too. Each
  transfer keeps the background it was sent with, so replacing the default only
  changes what comes next.

### Improvements

- **Updated preview image on docs and readme.** The preview image contains a new background image that is not cut off by the overlay.

### Security

- **Cleared a Dependabot alert in devalue**, reached through Nuxt: a
  denial of service from malformed input to `devalue.parse`, fixed in 5.9.2.

## v0.2.1

### Improvements

- **The documentation site loads faster, especially on phones.** Its
  stylesheet is inlined into each page, the hero's text and buttons animate from
  the first paint instead of waiting for JavaScript, and the sections below the
  hero only hydrate once they scroll into view. Images are served at the size
  they are shown, the product screenshot loads lazily, and the colour tile no
  longer runs an animation the browser cannot hand to the compositor.

### Fixes

- **The download-page screenshot shows the card on the left**, where the app
  has put it since v0.2.0 — on the documentation site, in the README and in the
  link preview.

## v0.2.0

### New features

- **A documentation and marketing site at lokaltransfer.com**, a statically
  generated Nuxt project under `docs/`: a landing page, a thirteen-part guide
  from installation to troubleshooting, and a REST API reference, plus a sitemap
  and an `llms.txt`. CI builds it alongside the app.

- **Ten languages.** French, Spanish, Italian, Dutch, Polish, Ukrainian,
  Portuguese and Czech join English and German — the same ten as LokalBoards,
  in the same order — for the interface and for every outbound e-mail alike,
  chosen as before with `NUXT_LANGUAGE`.

  Three of them count differently. Polish, Ukrainian and Czech have one, few and
  many, and vue-i18n's built-in three-form rule is zero, one and other, so "5
  plików" would have rendered as "5 pliki". Those three carry three forms in
  every count string and a plural rule of their own, written once in
  `app/utils/locales.ts` and read by the interface, the mail renderer and the
  vue-i18n config, so no two of them can disagree about a plural. The same
  table names the regional tag each language's dates are formatted in, which
  the interface and the mail had each been hard-coding as `de-DE`-or-`en-GB`.

  A unit test holds every locale to the English one key by key — nothing
  missing, nothing extra, no empty string, every placeholder kept, the right
  number of plural forms — and pins the Slavic rules on the counts that tell
  them apart: 22 is "few" in Polish and Ukrainian but "many" in Czech, and 21 is
  singular in Ukrainian alone.

### Security

- **Cleared three Dependabot alerts** — `fast-uri` (high, host confusion via
  percent-encoded scheme normalization), `@tiptap/core` (moderate, `__proto__`
  turned into inherited executable DOM attributes) and `qs` (moderate,
  `arrayLimit` bypass). None is a package this project imports, so all three are
  pinned with overrides rather than by bumping a direct dependency. `pnpm audit`
  reports zero.

  Dependabot could not produce an update for any of them, and the reasons are
  worth recording.

  `fast-uri` and `qs` arrive through `ajv` and `express`, whose ranges (`^3.0.1`,
  `^6.x`) already permit the fixed versions — the lockfile was simply holding an
  older resolution, and `pnpm update` would not move it. Two scoped overrides.

  `@tiptap/*` is the interesting one. It reaches this project as **auto-installed
  peer dependencies** of `@nuxt/ui`, declared as `^3` — so 3.24.0 satisfies the
  range and nothing would ever move it, which is exactly what Dependabot ran
  into. Overriding `@tiptap/core` alone does not work either: the 36 sibling
  packages peer-pin `@tiptap/core` to an *exact* version, so raising core on its
  own leaves every extension demanding the version it just left. All 37 are
  therefore listed, and move together to 3.31.2.

  `@nuxt/ui` went from 4.10.0 to 4.11.0 as a side effect of investigating the
  tiptap resolution. It is within the range already declared and not required by
  any of the three fixes; the interface was checked after the bump.

- **Cleared eleven more Dependabot alerts**, none of them across a major
  version: nodemailer 9.1.1 (a denial of service in the address parser, two
  recipient-domain validation bypasses, and `resolveContent()` escaping the
  file and URL access sandbox), svgo 4.1.0 (two `removeScripts` bypasses), hono
  4.13.7 (a `toSSG()` path traversal, query parsing past the URL fragment, and
  unbounded `parseBody()` nesting), and vitest with `@vitest/mocker` 4.1.11 (a
  path traversal through redirect mocks, development only).

### Fixes

- **The upload's overall progress is a ring.** While a transfer runs, the figure
  worth looking at is the whole operation, not any one file — so it gets the room:
  an arc on a track with the percentage counting in the middle, and the per-file
  bars still in the list above for the detail. The documentation site's upload
  feature shows the same ring.

  It springs to each reading rather than easing between them. Progress arrives
  per chunk of the stream, several times a second, so a smooth tween between
  chunks was drawing readings the transfer never reported.

  A drop snaps instead of springing. A reading only falls when a new transfer has
  begun, and easing the arc back down reads as progress being lost — the
  documentation site's looping demo showed exactly that at the end of each cycle,
  unwinding from 100 to 0 over a second. Measured across a full loop afterwards:
  one clean drop, then a clean sweep.

  The arc is one circle whose dash pattern is its own circumference, offset by
  however much is left to run, so it is drawn *along* the track rather than being
  a second shape that has to be kept in register with it. The number beside it
  animates per digit, columns keyed from the right so the ones column stays put
  as the figure gains a digit — Motion's own `AnimateNumber` would do this, but
  it is a Motion+ component and ships in no published version of `motion-v`.

  This puts `motion-v` in the application bundle, not just the documentation
  site's. The reduced-motion treatment differs between the two on purpose: the
  site's fragments are decoration and stop, while a progress reading is the
  feedback itself and keeps moving.

- **The upload progress bar could run outside its own track.** `UProgress`
  renders a full-width indicator and slides it into place with
  `translateX(-(100 - percent)%)`, so at 20% the element sits some 400px to the
  left of its track and only `overflow: hidden` keeps it out of sight. Chrome
  clips it; WebKit does not reliably, and the composer gave it two well-known
  reasons not to — a `backdrop-blur` ancestor and a `rounded-full` track. The bar
  then ran out of its wrapper and across the card.

  Both bars — the overall one and the per-file one — now fill by width instead,
  so nothing ever extends past the track and there is nothing left to clip.
  Measured across an upload: the fill's maximum overhang is 0px on every edge,
  against 398px before. Sizes and colours still mirror the Nuxt UI theme, and the
  value is clamped to 0–100, which is the other way a fill could overflow.

- **The compose page and the download page are now the same composition.** The
  card sits against the left edge of the layout — lined up under the logo — and
  the background photograph fills the rest of the viewport, which is what a
  background is for and what the download page already did. The two pages differ
  in what is in the card, not in how the page is built.

  The photograph is no longer washed out on the compose page either. That wash
  existed to keep the page heading legible over an arbitrary image; the heading
  moved inside the card, where it has an opaque surface under it, so there is no
  loose text left to protect and no reason to fade a picture the operator chose.

  The card is centred vertically with auto margins rather than by justifying the
  flex container: the compose form is often taller than the viewport, and
  centring by justification would put the top of it above the scroll origin,
  where it cannot be reached. Checked at 600px tall, where the form overflows —
  it starts below the header and the page scrolls normally.

- **The download card moved back to the left.**

- **The compose page kept its "Neue Übertragung" heading after sending.** The
  form it named had been replaced by the result card, so the page was headed by a
  description of something no longer on screen. The composer now tells the page
  when it has swapped, and the heading goes with the form; the card is centred on
  the viewport rather than left at the top of a mostly empty page.

- **Six environment variables were silently ignored by the interface.**
  `NUXT_APP_NAME`, `NUXT_LANGUAGE`, `NUXT_MAX_FILE_SIZE_MB`,
  `NUXT_MAX_FILES_PER_TRANSFER`, `NUXT_DEFAULT_RETENTION_DAYS` and
  `NUXT_TIMEZONE` all reached the server and none of them reached the browser,
  so the app name in the title and the sidebar, both upload limits, the default
  retention in the composer and the timezone every date is rendered in were
  whatever the image was built with.

  Nuxt maps `runtimeConfig.public.foo` to `NUXT_PUBLIC_FOO` and to nothing else.
  These six sat under `public` fed from plain `NUXT_*` names — and because
  `nuxt.config.ts` is evaluated during the build, that bakes in whatever the
  *build machine* had, after which no variable can dislodge it. The keys looked
  configurable, were documented as configurable, and were not.

  It is invisible in development, where the build and the run share one
  environment, and total on a prebuilt image — which is how this app is meant to
  run. Confirmed against a production build: started with `NUXT_APP_NAME`,
  `NUXT_MAX_FILE_SIZE_MB`, `NUXT_DEFAULT_RETENTION_DAYS` and `NUXT_TIMEZONE` all
  set, the browser still received `LokalTransfer`, `2048` and `14`, while the
  `NUXT_PUBLIC_COLOR_*` variables came through — the segment in the name being
  the only difference between them.

  They are now server-side keys, resolved during SSR and carried to the browser
  in the payload by `useSettings()` — the shape LokalBoards already uses for the
  same two values. No variable is renamed. Mutating `runtimeConfig.public` from a
  Nitro plugin is not an alternative: it is frozen in production and assigning to
  it crashes the server on boot.

  A unit test now fails if any key under `public` is fed by a variable without a
  `PUBLIC_` segment. The mistake is invisible at the call site and costs nothing
  to make again, so it is pinned rather than left to review.

## v0.1.5

### Security

- **`create-admin` no longer handles a secret it can leak.** The previous
  release stopped printing a generated password to non-interactive output, but
  the value still flowed into `console.log` — so CodeQL still flagged it, rightly:
  a runtime `isTTY` branch is not a guarantee about where the string can end up.

  The script no longer generates or prints a password at all. It is typed at a
  hidden prompt, or supplied in `ADMIN_PASSWORD` for an unattended run, and a
  password passed as a command-line argument is now **refused** rather than
  accepted — argv is visible to `ps` for every user on the machine and is
  recorded in shell history, which was the quieter of the two leaks.

  Nothing sensitive reaches stdout, so there is no path left for a CI log, a
  `| tee`, or captured container output to record.

### Notes

- **CodeQL's `js/insufficient-password-hash` on `hashApiKey` needs dismissing in
  the code-scanning UI.** The finding is a false positive — the input is 32 bytes
  from the CSPRNG, so there is nothing to brute-force, and bcrypt would make
  verification a scan over every stored key instead of an indexed lookup. The
  `// codeql[...]` comment added last release did not suppress it: GitHub's
  default setup does not honour inline suppressions, and an inert directive in
  the source reads as a working one. It has been removed and the reasoning left
  as a comment instead.

## v0.1.4

### Security

- **`create-admin` no longer prints a generated password into captured output.**
  It has to reach the operator somehow and the console is the only channel the
  script has, but the same line also wrote the administrator's password into a CI
  log, a `| tee setup.log`, or whatever captures `docker compose up` — files that
  outlive the run and are rarely treated as secrets. It now prints only to an
  interactive terminal, and otherwise says so and points at the third argument.
  Found by CodeQL (`js/clear-text-logging`).

- **Both workflows declare `permissions: contents: read`.** Without an explicit
  block, `GITHUB_TOKEN` inherits the repository default, which on older
  repositories is read-write — far more than linting, testing or pushing to
  Docker Hub with separate credentials needs. Found by CodeQL
  (`actions/missing-workflow-permissions`).

### Notes

- **CodeQL's `js/insufficient-password-hash` on `hashApiKey` is a false
  positive**, and the code is deliberately unchanged. The rule fires on a fast
  hash reaching what it takes to be a password; the input here is 32 bytes from
  the CSPRNG, so there is nothing to brute-force and bcrypt would be actively
  worse — its cost only buys something against guessable secrets, and its
  per-row salt would make verification a scan over every stored key instead of
  an indexed lookup. Suppressed at the call with a comment rather than dismissed
  silently, so the reasoning is where the next reader looks.

## v0.1.3

### Security

- **Cleared all 22 Dependabot alerts** — 2 critical, 12 high, 6 moderate, 2 low —
  in `shell-quote`, `tar`, `js-yaml`, `brace-expansion`, `nanoid`, `svgo`,
  `launch-editor`, `esbuild` and `@babel/core`. Every one arrives through
  something else; none is a package this project imports, so they are pinned with
  overrides rather than by bumping a direct dependency. `pnpm audit` now reports
  zero.

  Most are build- or development-time only, but not all: `brace-expansion`
  reaches production through `archiver`, which is what streams the download zip.

  Ranges are scoped to the affected major line, so a copy already outside the
  advisory — esbuild 0.25.x, brace-expansion 1.x — is not dragged across a major
  boundary for nothing. One forced major bump was unavoidable: the advisory for
  `js-yaml`'s `!!omap` resolution states the fix was not backported to 3.x or
  4.x, so 5.x is the only version that clears it.

  Two things worth knowing for next time. **pnpm 11 ignores `pnpm.overrides` in
  `package.json`** — overrides live in `pnpm-workspace.yaml`, and one written in
  the old place looks applied while doing nothing. And **the local audit database
  lagged GitHub's**: it missed the `nanoid` and `svgo` alerts entirely, so the
  Dependabot list was the authoritative one.

## v0.1.2

### Fixes

- **`NUXT_LANGUAGE` did not change the interface language.** The locale lives in
  runtimeConfig twice — `language` for the server, which renders outbound mail
  with no browser involved, and `public.language` for the interface — and Nuxt
  maps an environment variable to exactly one of them. `NUXT_LANGUAGE` reached
  only the first, so an instance configured for German sent German mail and
  served an English interface, and setting the documented variable could never
  fix it.

  Worst in Docker, which is how this app is meant to run: the image is built once
  with the defaults baked in and configured purely through the environment, so
  there was no build-time escape hatch either.

  The locale is now resolved on the server and carried to the browser in the
  payload, collapsing the two back into one knob. Mutating `public` from a Nitro
  plugin is not the way out — it is frozen in production and assigning to it
  crashes the server on boot, which is what the first attempt did.

### Improvements

- **The download page puts its card against one edge**, instead of centring it —
  which leaves the rest of the viewport to the background image and gives the
  per-transfer background something to do. Opt-in per page
  (`definePageMeta({ align: 'right' })`), so sign-in and password recovery stay
  centred: they have no background to make room for, and a lone form pinned to
  one side just looks unfinished.

  The background is also shown unwashed there. The overlay exists to keep text
  *outside* the panels legible over an arbitrary photograph — but the download
  page is chrome-free and the expiry moved inside the card, so there is no such
  text left, and fading the image only hid what the sender chose it for. Pages
  that do have loose text over the background keep the wash.

  The cards are opaque rather than 90% translucent. The frosted-glass effect let
  the background bleed through, so a white card read as grey on anything but a
  pale image — and legibility over an arbitrary photograph matters more here than
  the effect did.

  The expiry moved inside the card, above the title, on a tinted pill. It used to
  sit underneath on the page itself, where it was unreadable the moment a dark
  background was configured; no fixed text colour survives an arbitrary
  photograph. Leading with it also puts the deadline first, which is the thing a
  recipient has to act on.

- **`pnpm demo:screenshots`.** Builds the app, seeds a throwaway instance and
  captures every page in every language, with a browsable index pairing the
  languages side by side. The README's screenshot is one of those captures and is
  refreshed on every run, so it cannot show an interface that no longer exists.

  The seeded gallery's images are generated as real PNGs rather than shipped as
  assets, because the preview endpoint sniffs magic bytes and would 404 a
  placeholder — the very feature the screenshot exists to show. File sizes are
  fixture values rather than bytes on disk, so a transfer can list a 1.2 GB video
  without the script writing 1.2 GB for a screenshot.

- **Badges and a screenshot at the top of the README**, reading the Nuxt version,
  the app version and the published Docker tag from the repository itself so they
  follow a release instead of being typed by hand.

## v0.1.1

### Fixes

- **Two processes migrating one database at the same time corrupted the run.**
  `runMigrations` read `_migrations`, decided what was outstanding, and applied
  it — with nothing serialising that between processes. Two starting against the
  same fresh database both saw an empty table, both decided the same migration
  was outstanding, and the second one's `ALTER TABLE` failed with a duplicate
  column.

  Found by CI on its very first run, where the database genuinely was new; every
  local run had migrated long ago, so the window never opened here. It was not a
  test-only fault — a rolling deploy or a second replica would hit it just as
  hard, and the published image would have carried it.

  Migration runs are now serialised with a MySQL advisory lock, held on its own
  pooled connection because `GET_LOCK` is per-connection while the migrations run
  through the pool. The applied-list is read *after* the lock is taken; reading
  before would reintroduce the stale view the lock exists to prevent. Verified
  both ways with eight concurrent migrators against a brand-new database: 7 of 8
  fail without the lock, 0 of 8 with it.

- **An interrupted migration could brick an instance permanently.** The runner
  records a migration as applied only after it succeeds, so a process killed
  between an `ALTER TABLE` and that record would re-run the same `ALTER` on the
  next boot and fail on a duplicate column — for ever, since startup could never
  get past it. The two column-adding migrations now check for the column first,
  making a re-run a no-op. The lock does not help here; this is a separate hole.

- **The release workflow tried to sync the README to Docker Hub and couldn't.**
  That endpoint refuses personal access tokens and accepts only the account
  password, so the step failed with `Forbidden` on every release — after the
  image had already been pushed, so nothing was ever actually missing. Removed
  rather than fixed: keeping a cosmetic field in sync is not worth putting a
  credential with full account access into CI. The description is set once by
  hand in the Docker Hub UI.

## v0.1.0

The first release. A self-hosted WeTransfer alternative: send files to clients,
and let them send files back, without either side needing a third-party service.

### Sending and receiving

- **Transfers with streamed uploads.** Files are uploaded one request each and
  piped straight to disk with busboy rather than buffered in memory, so a 20 GB
  transfer costs the same working set as a 20 MB one. A transfer is created as a
  draft, files are added to it with per-file progress, and sending is a separate
  step — which is what makes retrying one failed file possible instead of
  starting over.

- **Guests can send files *to* you.** An administrator adds an outside contact's
  address; that contact has no password, receives a one-time sign-in link, and
  gets an upload form where they pick which team member should receive the files.
  This is the half that ordinary file-transfer services don't do, and it is the
  reason the app exists rather than a link to WeTransfer.

  A guest may only address internal members, resolved from ids against the user
  table. Accepting addresses from the request would have turned the instance into
  an open mail relay for anyone holding a magic link.

- **Link-only transfers.** Leave the recipient list empty and nothing is
  e-mailed: the sender gets the link on screen and passes it on themselves, by
  message or chat or their own mail client.

- **Optional share passwords, and a gallery layout.** A password turns a
  forwarded link into something that still needs a second piece of information.
  The gallery layout renders image thumbnails inline, which is what makes the app
  usable for a shoot or a family event rather than only for documents.

- **Retention, enforced twice.** Every transfer expires — 14 days by default, up
  to 90, or never. The download routes refuse an expired transfer the moment it
  lapses, so the promise made to the sender is exact and doesn't depend on task
  timing; a scheduled sweep then deletes the files from disk and the rows from
  the database, which is what makes "the files are deleted from the server"
  literally true rather than merely "unreachable".

- **A warning before the files go.** Shortly before a transfer lapses its sender
  gets one e-mail — with the download count so far, because "not downloaded yet"
  the day before deletion is the case worth acting on. It goes to the sender
  rather than the recipients: the sender is the one who can act on it, and
  warning recipients would turn one expiry into as many extra outbound mails as
  the transfer has addresses.

- **Responsive HTML mail.** Eight templates in English and German, table-based
  and inline-styled so they survive Outlook, with the accent colour taken from
  the instance's own configuration.

### Access

- **No public sign-up, by design.** Accounts exist because an administrator
  created them. That is the entire access-control model: anyone who can upload is
  someone you put on the list. An env-seeded administrator solves the
  first-run problem that this otherwise creates.

- **Sessions, magic links and password resets.** Session cookies backed by a
  table, bcrypt hashes in a separate `account` table, and one-time tokens
  distinguished by purpose so a magic link can never be redeemed as a password
  reset. Every one of those endpoints is rate limited per IP and answers
  identically for known and unknown addresses, so the app cannot be used to test
  whether someone has an account here.

### Automation

- **A REST API with scoped keys.** Everything the web interface does with
  transfers can be driven over HTTP. Keys are stored as SHA-256 hashes — a leaked
  database yields nothing usable — shown once, revocable, optionally expiring,
  and optionally read-only.

  Two narrowings are deliberate. A key can never administer users, even an
  admin's key, because those endpoints delete accounts and long-lived credentials
  end up in CI configs. And a key can never mint or revoke another key, or one
  leaked key could bootstrap itself into a permanent replacement.

- **An MCP server.** Seven tools let an AI assistant send and manage transfers on
  your behalf, authenticating with the same key as the REST API. Uploading is
  deliberately not a tool — file bytes have no business inside a tool call — so
  `createTransfer` returns the URL to POST them to and the server's instructions
  explain the flow.

### Interface

- **Neutral plus exactly one accent.** The whole interface is white, grey and
  black with a single configurable colour. An eleven-step ramp is generated at
  runtime from one hex, so `NUXT_PUBLIC_COLOR_PRIMARY` themes the app, the mail
  and the favicon without a rebuild.

- **English and German**, chosen at runtime, in the interface and in outbound
  mail alike.

- **Inter, self-hosted.** Downloaded at build time and served from the instance,
  so a page load makes no request to a font CDN.

### Running it

- **A Docker image that brings its own database.** `docker run` on a machine with
  nothing but Docker on it gives a working instance: the image carries MySQL 8,
  so there is no database to provision and no second container to wire up.

  Setting `NUXT_MYSQL_HOST` to anything other than `localhost` makes the
  container skip its built-in MySQL entirely — it never starts the process. That
  is the better arrangement for anything long-lived, and the built-in database
  exists so the first run works rather than because it is the best place to keep
  data.

  Built on the official MySQL image rather than on Node, which is the wrong way
  round for a Node app but the right way round here: the database is the part
  with exacting requirements, while Node is a tarball that drops onto any glibc.
  MySQL specifically and not MariaDB, because the schema uses a MySQL 8
  collation.

- **`/api/health`** reports 200 only when the database answers, so a container
  that has lost its database is marked unhealthy instead of sitting in a load
  balancer serving errors.

### Under the hood

- **Ordered, append-only migrations** run at startup behind a memoized promise
  everything else awaits — Nitro does not guarantee plugin order, and the admin
  bootstrap was observed running before the tables existed.

- **Uploads live outside `public/`** under random stored names, with the original
  filename kept in the database and reattached only in the `Content-Disposition`
  header. That removes path traversal, reserved names and case-insensitive
  overwrites as a class of problem rather than sanitising them one at a time.

- **Inline images are sniffed by magic bytes**, not by filename or declared type,
  and served with `nosniff` and a sandbox CSP. An HTML file renamed to `.png`
  never renders on this origin.

- **151 tests** across three layers: pure logic, the scheduled sweep against a
  real database and real files, and end-to-end over HTTP for the paths that only
  exist as a running request — the streamed upload, the streamed zip, magic-link
  sign-in and password reset. They run against their own database and refuse to
  start if its name doesn't say "test".
