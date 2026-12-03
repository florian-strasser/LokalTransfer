import { randomBytes } from 'node:crypto'
import {
  addScriptNonce,
  baselineSecurityHeaders,
  contentSecurityPolicy
} from '../utils/securityHeaders'

// Security headers on every response, and a Content-Security-Policy with a fresh
// nonce on every rendered page. See server/utils/securityHeaders.ts for what each
// one is for.
//
// Not in development: Vite's client and the Nuxt devtools inject scripts and
// frames of their own, and a policy loose enough for them would prove nothing.
// The test suite runs against a production build, so it sees the real thing.

export default defineNitroPlugin((nitroApp) => {
  if (import.meta.dev) return

  nitroApp.hooks.hook('request', (event) => {
    // Set before the handler runs, so a handler with stricter needs (the inline
    // image preview, with its own sandboxed policy) overrides rather than loses.
    setResponseHeaders(event, baselineSecurityHeaders(String(useRuntimeConfig(event).appUrl || '')))
  })

  nitroApp.hooks.hook('render:html', (html, { event }) => {
    const nonce = randomBytes(16).toString('base64')

    html.head = html.head.map(chunk => addScriptNonce(chunk, nonce))
    html.bodyPrepend = html.bodyPrepend.map(chunk => addScriptNonce(chunk, nonce))
    html.body = html.body.map(chunk => addScriptNonce(chunk, nonce))
    html.bodyAppend = html.bodyAppend.map(chunk => addScriptNonce(chunk, nonce))

    const backgroundImage = String(useRuntimeConfig(event).public.backgroundImage || '')
    setResponseHeader(event, 'Content-Security-Policy', contentSecurityPolicy(nonce, backgroundImage))
  })
})
