// The headers every response carries, and the Content-Security-Policy every page
// carries. Applied by server/plugins/2.security-headers.ts; kept here, apart
// from the plugin, so they can be tested without a server.
//
// Endpoints that hand out uploads set stricter headers of their own (see
// inlineImageHeaders in images.ts) and those win: the baseline is set as the
// request comes in, before any handler runs.

/**
 * Headers for every response. HSTS only when the instance is served over HTTPS
 * — a browser ignores it on plain HTTP anyway, but an instance that is reached
 * on http://localhost has no business announcing it.
 */
export function baselineSecurityHeaders(appUrl: string): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    // Nothing here is meant to be shown inside someone else's page; a download
    // page in a frame is a clickjacking surface and nothing else. CSP's
    // frame-ancestors says the same to newer browsers, on pages.
    'X-Frame-Options': 'DENY',
    // A download link is a secret, and the download page links out (the
    // background credit, the privacy policy). Other sites get no Referer at all.
    'Referrer-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()'
  }

  if (appUrl.trim().toLowerCase().startsWith('https://')) {
    headers['Strict-Transport-Security'] = 'max-age=31536000'
  }

  return headers
}

/**
 * The origin of an absolute http(s) URL, or null for anything else (a path into
 * public/ is already covered by 'self').
 */
export function imageOrigin(value: string): string | null {
  const url = value.trim().startsWith('//') ? `https:${value.trim()}` : value.trim()
  if (!/^https?:\/\//i.test(url)) return null
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

/**
 * The policy for a rendered page. Scripts must come from this origin or carry
 * the page's nonce — Nuxt inlines its runtime config as a script, and that one
 * gets the nonce. Styles stay open to inline: Vue binds `style` attributes and
 * the theme colours are written into a <style> in the head. Images may come
 * from the instance's background image host, the only external resource the
 * app loads.
 */
export function contentSecurityPolicy(nonce: string, backgroundImage: string): string {
  const imageSources = ['\'self\'', 'data:', 'blob:']
  const background = imageOrigin(backgroundImage)
  if (background) imageSources.push(background)

  return [
    'default-src \'self\'',
    `script-src 'self' 'nonce-${nonce}'`,
    'style-src \'self\' \'unsafe-inline\'',
    `img-src ${imageSources.join(' ')}`,
    'font-src \'self\'',
    'connect-src \'self\'',
    'object-src \'none\'',
    'base-uri \'self\'',
    'form-action \'self\'',
    'frame-ancestors \'none\''
  ].join('; ')
}

/** Give every <script> in a chunk of rendered HTML the page's nonce. */
export function addScriptNonce(html: string, nonce: string): string {
  return html.replace(/<script(?=[\s>])(?![^>]*\snonce=)/gi, `<script nonce="${nonce}"`)
}
