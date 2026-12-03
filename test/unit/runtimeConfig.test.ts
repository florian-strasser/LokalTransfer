import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// Nuxt maps `runtimeConfig.public.foo` to the environment variable
// `NUXT_PUBLIC_FOO`, and to nothing else. So a public key written as
// `foo: process.env.NUXT_FOO` is not configuration at all: `nuxt.config.ts` runs
// during the build, so the value is whatever the *build machine* had, and no
// variable can change it afterwards.
//
// It shipped that way. On a prebuilt Docker image — the way this app is meant to
// run — NUXT_APP_NAME, NUXT_LANGUAGE, NUXT_MAX_FILE_SIZE_MB,
// NUXT_MAX_FILES_PER_TRANSFER, NUXT_DEFAULT_RETENTION_DAYS and NUXT_TIMEZONE
// were all silently ignored by the interface, while appearing to work in
// development, where the build and the run share one environment.
//
// The mistake is invisible at the call site and costs nothing to make again, so
// it is pinned here rather than left to review.

const source = readFileSync(
  fileURLToPath(new URL('../../nuxt.config.ts', import.meta.url)),
  'utf8'
)

/** The body of a `key: {` … `}` block, matched by counting braces. */
function block(text: string, opening: string): string {
  const start = text.indexOf(opening)
  expect(start, `expected to find "${opening}" in nuxt.config.ts`).toBeGreaterThan(-1)

  let depth = 0
  for (let i = start + opening.length - 1; i < text.length; i++) {
    if (text[i] === '{') depth++
    else if (text[i] === '}' && --depth === 0) return text.slice(start, i)
  }

  throw new Error(`unbalanced braces after "${opening}"`)
}

const runtimeConfig = block(source, 'runtimeConfig: {')
const publicBlock = block(runtimeConfig, 'public: {')
const serverBlock = runtimeConfig.replace(publicBlock, '')

/** The keys written in a block, at any depth. */
const keys = (text: string) =>
  [...text.matchAll(/^\s*([a-zA-Z0-9]+):/gm)].map(match => match[1]!)

describe('runtimeConfig', () => {
  // Every key is overridden from its NUXT_* variable when the server starts, so
  // a default has no reason to read the environment — and every reason not to:
  // nuxt.config.ts runs during the build, and whatever it reads is written into
  // .output. The keys used to be `process.env.NUXT_X || default`, which put the
  // build machine's database and SMTP passwords into the bundle. (It is also how
  // the public-key mistake described above came about.)
  it('reads nothing from the build environment', () => {
    expect(runtimeConfig).not.toMatch(/process\.env|import\.meta\.env/)
  })

  // The audit that found the above also found default credentials: an instance
  // started without its database settings tried root / root1234.
  it.each(['mysqlUser', 'mysqlPassword', 'emailUser', 'emailPass', 'adminPassword'])(
    '%s has no default',
    (key) => {
      expect(runtimeConfig).toMatch(new RegExp(`\\b${key}: '',`))
    }
  )
})

describe('the settings useSettings() resolves', () => {
  // These six are read by the browser but configured without a PUBLIC_ segment
  // (NUXT_APP_NAME, NUXT_LANGUAGE, …), so they have to live server-side and
  // travel in the payload. Moved into `public`, Nuxt would only ever look for
  // NUXT_PUBLIC_APP_NAME and the documented variable would do nothing.
  const required = [
    'appName',
    'language',
    'maxFileSizeMb',
    'maxFilesPerTransfer',
    'defaultRetentionDays',
    'timezone'
  ]

  it.each(required)('%s is a server-side runtimeConfig key', (key) => {
    expect(keys(serverBlock)).toContain(key)
    expect(keys(publicBlock)).not.toContain(key)
  })

  it('the public block is really being looked at', () => {
    expect(keys(publicBlock)).toContain('colorPrimary')
  })
})
