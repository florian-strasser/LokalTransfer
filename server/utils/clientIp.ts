import { BlockList, isIP } from 'node:net'
import { getRequestHeader, type H3Event } from 'h3'

// Who sent this request — the address the rate limits count by, and the one
// recorded with a session.
//
// Until v0.4.3 that was X-Forwarded-For's *first* entry, whoever sent it. Both
// halves were wrong for a limiter: an instance reached directly let anyone send
// the header and pick a fresh address per request, stepping round the sign-in
// limit; and behind a proxy, the first entry is whatever the client wrote before
// the proxy appended the address it saw.
//
// So the header is only believed from a proxy, and read from the right: each
// proxy appends the address it saw, so behind N of them the client is the N-th
// entry from the end. NUXT_TRUST_PROXY says how many there are — `true` for one,
// a number for a chain (Cloudflare in front of nginx is 2), `false` for none.
// Left unset it is `auto`: one proxy is believed when the connection itself
// comes from loopback or a private network, which is where the reverse proxy
// this app is normally run behind sits (nginx on the same host, Traefik or Caddy
// on the Docker network), and nobody's header is believed when the connection
// comes straight from the internet. The same setting, read the same way, as in
// LokalBoards.

const LOCAL_NETWORKS = new BlockList()
for (const [network, prefix] of [
  ['127.0.0.0', 8], // loopback
  ['10.0.0.0', 8], // private
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['100.64.0.0', 10], // carrier-grade NAT, also what some container platforms hand out
  ['169.254.0.0', 16] // link-local
] as const) {
  LOCAL_NETWORKS.addSubnet(network, prefix, 'ipv4')
}
for (const [network, prefix] of [
  ['::1', 128], // loopback
  ['fc00::', 7], // unique local
  ['fe80::', 10] // link-local
] as const) {
  LOCAL_NETWORKS.addSubnet(network, prefix, 'ipv6')
}

/**
 * One address as it appears in a socket or a forwarding header, in the form it
 * is counted under — or null if it isn't an address at all. Ports and brackets
 * are dropped, and an IPv4 address seen through an IPv6 socket
 * (`::ffff:192.0.2.1`) is counted as the IPv4 address it is, so one client
 * doesn't get two budgets depending on how it arrived.
 */
export function normalizeIp(value: string | undefined | null): string | null {
  let address = value?.trim()
  if (!address) return null

  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(address)
  if (bracketed) address = bracketed[1]!
  else {
    const withPort = /^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/.exec(address)
    if (withPort) address = withPort[1]!
  }

  // A zone index (fe80::1%eth0) names an interface on this machine, not a client.
  address = address.replace(/%.*$/, '')

  const version = isIP(address)
  if (version === 4) return address
  if (version !== 6) return null

  address = address.toLowerCase()
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(address)
  return mapped && isIP(mapped[1]!) === 4 ? mapped[1]! : address
}

/** Loopback, a private network or link-local — where a reverse proxy sits. */
export function isLocalAddress(ip: string): boolean {
  const address = normalizeIp(ip)
  if (!address) return false
  return LOCAL_NETWORKS.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4')
}

/**
 * How many proxies to believe: a count, or "auto" (see above). Nuxt hands the
 * variable over already parsed, so `true`, `false` and `2` arrive as a boolean
 * and a number rather than text.
 */
export function trustedProxies(value: unknown): number | 'auto' {
  if (value === true) return 1
  if (value === false) return 0
  if (typeof value === 'number') {
    return Number.isInteger(value) && value > 0 ? Math.min(value, 10) : 0
  }

  const text = String(value ?? '').trim().toLowerCase()
  if (text === '' || text === 'auto') return 'auto'
  if (text === 'true') return 1

  const hops = Number(text)
  // Anything else, "false" and junk included, believes nobody.
  return Number.isInteger(hops) && hops > 0 ? Math.min(hops, 10) : 0
}

/** The client's entry in an X-Forwarded-For list, counted `hops` from the end. */
export function forwardedClient(header: string | null | undefined, hops: number): string | null {
  if (!header || hops <= 0) return null

  const entries = header.split(',').map(entry => entry.trim()).filter(Boolean)
  if (!entries.length) return null

  return normalizeIp(entries[Math.max(0, entries.length - hops)])
}

/**
 * The client's address, from the connection's peer and the X-Forwarded-For
 * header. If the header is believed but its entry is not an address, the
 * proxy's own address is used rather than a guess.
 */
export function resolveClientIp(
  peer: string | null | undefined,
  header: string | null | undefined,
  trust: number | 'auto'
): string | null {
  const address = normalizeIp(peer)
  const hops = trust === 'auto' ? (address && isLocalAddress(address) ? 1 : 0) : trust
  return forwardedClient(header, hops) || address
}

/** The client's address for this request, or null if there is none to be had. */
export function requestClientIp(event: H3Event): string | null {
  return resolveClientIp(
    event.node.req.socket?.remoteAddress,
    getRequestHeader(event, 'x-forwarded-for'),
    trustedProxies(useRuntimeConfig(event).trustProxy)
  )
}

/**
 * The key the rate limiters count by: the client's address, or a constant when
 * there is none, so the limiter still applies.
 */
export function clientIp(event: H3Event): string {
  return requestClientIp(event) || 'unknown'
}
