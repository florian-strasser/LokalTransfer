import { describe, expect, it } from 'vitest'
import {
  addScriptNonce,
  baselineSecurityHeaders,
  contentSecurityPolicy,
  imageOrigin
} from '../../server/utils/securityHeaders'

describe('baselineSecurityHeaders', () => {
  it('forbids framing and sniffing, and keeps the Referer at home', () => {
    const headers = baselineSecurityHeaders('http://localhost:3000')
    expect(headers['X-Frame-Options']).toBe('DENY')
    expect(headers['X-Content-Type-Options']).toBe('nosniff')
    expect(headers['Referrer-Policy']).toBe('same-origin')
    expect(headers['Permissions-Policy']).toContain('camera=()')
  })

  it('announces HSTS only for an instance served over HTTPS', () => {
    expect(baselineSecurityHeaders('http://localhost:3000')).not.toHaveProperty('Strict-Transport-Security')
    expect(baselineSecurityHeaders('https://transfer.example.com')['Strict-Transport-Security'])
      .toBe('max-age=31536000')
  })
})

describe('contentSecurityPolicy', () => {
  const policy = contentSecurityPolicy('abc123', '')
  const directive = (text: string, name: string) =>
    text.split('; ').find(part => part.startsWith(`${name} `))

  it('only runs scripts from here or with the page nonce', () => {
    expect(directive(policy, 'script-src')).toBe('script-src \'self\' \'nonce-abc123\'')
    expect(policy).not.toContain('unsafe-eval')
    expect(directive(policy, 'script-src')).not.toContain('unsafe-inline')
  })

  it('cannot be framed, embedded into, or re-based', () => {
    expect(directive(policy, 'frame-ancestors')).toBe('frame-ancestors \'none\'')
    expect(directive(policy, 'object-src')).toBe('object-src \'none\'')
    expect(directive(policy, 'base-uri')).toBe('base-uri \'self\'')
    expect(directive(policy, 'form-action')).toBe('form-action \'self\'')
  })

  it('lets the configured background image load from its host', () => {
    const withBackground = contentSecurityPolicy('n', 'https://images.example.com/photo.jpg?w=2000')
    expect(directive(withBackground, 'img-src')).toBe('img-src \'self\' data: blob: https://images.example.com')
  })

  it('adds no host for a background that lives in public/', () => {
    expect(directive(contentSecurityPolicy('n', '/backgrounds/default.jpg'), 'img-src'))
      .toBe('img-src \'self\' data: blob:')
  })
})

describe('imageOrigin', () => {
  it.each([
    ['https://images.example.com/a.jpg', 'https://images.example.com'],
    ['http://images.example.com:8080/a.jpg', 'http://images.example.com:8080'],
    ['//cdn.example.com/a.jpg', 'https://cdn.example.com'],
    ['/a.jpg', null],
    ['javascript:alert(1)', null],
    ['', null]
  ])('%s → %s', (input, expected) => {
    expect(imageOrigin(input)).toBe(expected)
  })
})

describe('addScriptNonce', () => {
  it('gives every script the nonce', () => {
    const html = '<script>window.__NUXT__={}</script><script type="module" src="/_nuxt/a.js"></script>'
    expect(addScriptNonce(html, 'n')).toBe(
      '<script nonce="n">window.__NUXT__={}</script><script nonce="n" type="module" src="/_nuxt/a.js"></script>'
    )
  })

  it('leaves look-alikes and scripts that already carry one alone', () => {
    expect(addScriptNonce('<scripts></scripts>', 'n')).toBe('<scripts></scripts>')
    expect(addScriptNonce('<script nonce="x"></script>', 'n')).toBe('<script nonce="x"></script>')
  })
})
