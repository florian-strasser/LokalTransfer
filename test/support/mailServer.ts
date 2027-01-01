import { createServer, type AddressInfo, type Socket } from 'node:net'

// A mail server for the end-to-end tests: enough SMTP to take a message and
// remember it, on a loopback port, so nothing leaves the machine. The database
// holds only hashes of the codes and links that are mailed, so the mail is the
// one place a test can read them — as it is for the person who gets it. After
// the one in LokalBoards' tests/email.

interface Mail { to: string[], body: string }

export interface MailServer {
  /** The settings that point the app's server here. */
  env: Record<string, string>
  /** The token in the newest link of that kind mailed to an address. */
  linkTokenFor: (email: string, kind: 'magic' | 'reset-password') => string
  /** The newest two-factor code mailed to an address. */
  codeFor: (email: string) => string
  stop: () => Promise<void>
}

/** The text of a message, its transfer encoding undone. */
function bodyOf(raw: string): string {
  const split = raw.indexOf('\n\n')
  const encoding = raw.slice(0, split).match(/^content-transfer-encoding:\s*(\S+)/im)?.[1]?.toLowerCase()
  const body = raw.slice(split + 2)
  if (encoding === 'base64') return Buffer.from(body, 'base64').toString('utf8')
  if (encoding !== 'quoted-printable') return body
  return Buffer.from(
    body.replace(/=\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16))),
    'binary'
  ).toString('utf8')
}

export async function startMailServer(): Promise<MailServer> {
  const inbox: Mail[] = []
  const sockets = new Set<Socket>()

  const server = createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => {})

    const say = (line: string) => socket.write(`${line}\r\n`)
    let buffer = ''
    let to: string[] = []
    // The lines of the message being received, or null between messages.
    let message: string[] | null = null

    const receive = (line: string) => {
      if (message) {
        if (line !== '.') return void message.push(line.startsWith('..') ? line.slice(1) : line)
        inbox.push({ to, body: bodyOf(message.join('\n')) })
        message = null
        to = []
        return void say('250 Ok')
      }
      switch (line.split(/[ :]/)[0]!.toUpperCase()) {
        case 'EHLO':
          say('250-localhost')
          return void say('250 AUTH PLAIN')
        case 'AUTH': return void say('235 Accepted')
        case 'RCPT':
          to.push(line.match(/<([^>]*)>/)?.[1] ?? '')
          return void say('250 Ok')
        case 'DATA':
          message = []
          return void say('354 Go ahead')
        case 'QUIT':
          say('221 Bye')
          return void socket.end()
        default: return void say('250 Ok')
      }
    }

    say('220 localhost')
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => {
      buffer += chunk
      for (let at = buffer.indexOf('\r\n'); at !== -1; at = buffer.indexOf('\r\n')) {
        const line = buffer.slice(0, at)
        buffer = buffer.slice(at + 2)
        receive(line)
      }
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))

  const newest = (email: string, pattern: RegExp, what: string) => {
    for (const mail of inbox.toReversed()) {
      const found = mail.to.includes(email) && mail.body.match(pattern)?.[1]
      if (found) return found
    }
    throw new Error(`no ${what} was mailed to ${email}`)
  }

  return {
    env: {
      NUXT_EMAIL_TRANSPORT: '',
      NUXT_EMAIL_HOST: '127.0.0.1',
      NUXT_EMAIL_PORT: String((server.address() as AddressInfo).port),
      NUXT_EMAIL_SECURE: 'false'
    },
    linkTokenFor: (email, kind) => newest(email, new RegExp(`/${kind}/([0-9a-f-]{36})`), `${kind} link`),
    codeFor: email => newest(email, />(\d{6})<\/td>/, 'code'),
    stop: () => new Promise((resolve) => {
      for (const socket of sockets) socket.destroy()
      server.close(() => resolve())
    })
  }
}
