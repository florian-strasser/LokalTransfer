import { describe, expect, it } from 'vitest'
import {
  forwardedClient,
  isLocalAddress,
  normalizeIp,
  resolveClientIp,
  trustedProxies
} from '../../server/utils/clientIp'

// The rate limits on sign-in, magic links, password resets and downloads are
// only as good as the address they count by. Until v0.4.3 that was the leftmost
// X-Forwarded-For entry, which the client writes itself — so a fresh made-up
// address per request meant a fresh budget per request.

describe('normalizeIp', () => {
  it.each([
    ['192.0.2.1', '192.0.2.1'],
    [' 192.0.2.1 ', '192.0.2.1'],
    ['192.0.2.1:51234', '192.0.2.1'],
    ['::ffff:192.0.2.1', '192.0.2.1'],
    ['2001:DB8::1', '2001:db8::1'],
    ['[2001:db8::1]:443', '2001:db8::1'],
    ['fe80::1%eth0', 'fe80::1']
  ])('%s is counted as %s', (input, expected) => {
    expect(normalizeIp(input)).toBe(expected)
  })

  it.each(['', 'unknown', 'example.com', '999.0.0.1', '192.0.2.1, 10.0.0.1', undefined, null])(
    '%s is not an address',
    (input) => {
      expect(normalizeIp(input)).toBeNull()
    }
  )
})

describe('isLocalAddress', () => {
  it.each(['127.0.0.1', '::1', '::ffff:127.0.0.1', '10.1.2.3', '172.20.0.4', '192.168.0.10', '100.64.0.1', 'fd12::1', '169.254.1.1'])(
    '%s is where a proxy would sit',
    (ip) => {
      expect(isLocalAddress(ip)).toBe(true)
    }
  )

  it.each(['203.0.113.9', '172.32.0.1', '8.8.8.8', '2001:db8::1', 'garbage'])('%s is not', (ip) => {
    expect(isLocalAddress(ip)).toBe(false)
  })
})

describe('trustedProxies', () => {
  it.each([
    [undefined, 'auto'],
    ['', 'auto'],
    ['auto', 'auto'],
    [true, 1],
    ['true', 1],
    [2, 2],
    ['2', 2],
    [false, 0],
    ['false', 0],
    ['nonsense', 0],
    [-1, 0],
    [99, 10]
  ])('%s means %s', (value, expected) => {
    expect(trustedProxies(value)).toBe(expected)
  })
})

describe('forwardedClient', () => {
  it('counts from the right', () => {
    expect(forwardedClient('1.1.1.1, 2.2.2.2, 3.3.3.3', 1)).toBe('3.3.3.3')
    expect(forwardedClient('1.1.1.1, 2.2.2.2, 3.3.3.3', 2)).toBe('2.2.2.2')
  })

  it('stops at the first entry when there are fewer than the proxies counted', () => {
    expect(forwardedClient('1.1.1.1', 2)).toBe('1.1.1.1')
  })

  it('believes nothing with no proxies, no header, or no address', () => {
    expect(forwardedClient('1.1.1.1', 0)).toBeNull()
    expect(forwardedClient(undefined, 1)).toBeNull()
    expect(forwardedClient(' , ', 1)).toBeNull()
    expect(forwardedClient('garbage', 1)).toBeNull()
  })
})

describe('resolveClientIp', () => {
  it('ignores the header from a client talking to the app directly', () => {
    // The attack: a public address claiming to be someone else.
    expect(resolveClientIp('203.0.113.9', '198.51.100.1', 'auto')).toBe('203.0.113.9')
  })

  it('cannot be rotated around from outside', () => {
    const seen = new Set(
      Array.from({ length: 20 }, (_, i) => resolveClientIp('203.0.113.9', `198.51.100.${i}`, 'auto'))
    )
    expect([...seen]).toEqual(['203.0.113.9'])
  })

  it('takes the address a proxy on this host or network appended', () => {
    expect(resolveClientIp('127.0.0.1', '203.0.113.9', 'auto')).toBe('203.0.113.9')
    expect(resolveClientIp('::ffff:172.18.0.2', '203.0.113.9', 'auto')).toBe('203.0.113.9')
  })

  it('ignores whatever the client put in front of what the proxy appended', () => {
    // nginx and friends append to the header they were sent, so a client's own
    // X-Forwarded-For survives on the left. The rightmost entry is the proxy's.
    expect(resolveClientIp('127.0.0.1', '1.1.1.1, 2.2.2.2, 203.0.113.9', 'auto')).toBe('203.0.113.9')
  })

  it('reads further back for a chain of proxies', () => {
    // Cloudflare appends the visitor, nginx appends Cloudflare.
    expect(resolveClientIp('127.0.0.1', '6.6.6.6, 203.0.113.9, 173.245.48.1', 2)).toBe('203.0.113.9')
  })

  it('believes nobody when told so, even a local peer', () => {
    expect(resolveClientIp('127.0.0.1', '203.0.113.9', 0)).toBe('127.0.0.1')
  })

  it('stays with the peer when the header has no address in it', () => {
    expect(resolveClientIp('127.0.0.1', 'garbage', 'auto')).toBe('127.0.0.1')
    expect(resolveClientIp('127.0.0.1', undefined, 'auto')).toBe('127.0.0.1')
  })

  it('is null without a peer or a believed header', () => {
    expect(resolveClientIp(undefined, '203.0.113.9', 'auto')).toBeNull()
  })
})
