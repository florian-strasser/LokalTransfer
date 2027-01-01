import { describe, expect, it } from 'vitest'
import type { RowDataPacket } from 'mysql2'
import { downloadLimitOf, isUsedUp, remainingDownloads } from '../../server/utils/download'
import { renderDownloadNoticeEmail, type EmailContext } from '../../server/utils/emailTemplates'
import { parseDownloadLimit } from '../../server/utils/validation'
import { LOCALES } from '../../app/utils/locales'
import type { TransferFile } from '../../server/utils/transfers'

// A download limit is per file: each file may be fetched that many times, alone
// or in the zip, and the transfer is used up once every file has been.

const transfer = (maxDownloads: number | null) => ({ id: 1, maxDownloads }) as unknown as RowDataPacket

const file = (downloadCount: number): TransferFile => ({
  id: downloadCount + 1,
  filename: 'a.pdf',
  storedName: 'x',
  mimeType: 'application/pdf',
  size: 1,
  downloadCount
})

describe('parseDownloadLimit', () => {
  it.each([undefined, null, '', 0, '0'])('%s means no limit', (value) => {
    expect(parseDownloadLimit(value)).toEqual({ ok: true, value: null })
  })

  it.each([[1, 1], ['3', 3], [1000, 1000]])('%s is a limit of %s', (value, expected) => {
    expect(parseDownloadLimit(value)).toEqual({ ok: true, value: expected })
  })

  it.each([-1, 1.5, 1001, 'often', true, [1], {}])('%s is refused, not guessed at', (value) => {
    expect(parseDownloadLimit(value)).toEqual({ ok: false })
  })
})

describe('the allowance', () => {
  it('has none without a limit', () => {
    expect(downloadLimitOf(transfer(null))).toBeNull()
    expect(remainingDownloads(transfer(null), file(500))).toBeNull()
    expect(isUsedUp(transfer(null), [file(500)])).toBe(false)
  })

  it('counts down per file', () => {
    expect(remainingDownloads(transfer(3), file(0))).toBe(3)
    expect(remainingDownloads(transfer(3), file(2))).toBe(1)
    expect(remainingDownloads(transfer(3), file(3))).toBe(0)
    // A count past the limit (a limit lowered by hand, say) is still none left.
    expect(remainingDownloads(transfer(3), file(7))).toBe(0)
  })

  it('is used up only when every file is', () => {
    expect(isUsedUp(transfer(1), [file(1), file(0)])).toBe(false)
    expect(isUsedUp(transfer(1), [file(1), file(1)])).toBe(true)
  })

  it('never calls a transfer without files used up', () => {
    expect(isUsedUp(transfer(1), [])).toBe(false)
  })
})

describe('renderDownloadNoticeEmail', () => {
  const ctx: EmailContext = {
    appName: 'LokalTransfer',
    appUrl: 'https://transfer.example.com',
    language: 'en',
    timezone: 'UTC',
    theme: { primary: '#CC0030', primaryDark: '#DE0F3B' }
  }
  const input = {
    subject: 'Logo files',
    recipients: ['client@example.com'],
    files: [{ filename: 'logo.svg', size: 1024 }, { filename: 'logo.png', size: 2048 }],
    downloaded: { zip: true } as const,
    downloadUrl: 'https://transfer.example.com/d/abc',
    sentAt: new Date('2026-12-01T10:00:00Z'),
    downloadedAt: new Date('2026-12-02T09:30:00Z')
  }

  it('names the transfer, links to it and says how it was downloaded', () => {
    const mail = renderDownloadNoticeEmail(ctx, input)
    expect(mail.subject).toBe('Your files have been downloaded: Logo files')
    expect(mail.html).toContain('https://transfer.example.com/d/abc')
    expect(mail.html).toContain('together as a ZIP')
    expect(mail.html).toContain('client@example.com')
  })

  it('escapes a file name, which the uploader chose', () => {
    const mail = renderDownloadNoticeEmail(ctx, {
      ...input,
      downloaded: { zip: false, filename: '<img src=x onerror=alert(1)>.png' }
    })
    expect(mail.html).not.toContain('<img src=x')
    expect(mail.html).toContain('&lt;img src=x onerror=alert(1)&gt;.png')
  })

  it('says a link-only transfer was mailed to nobody', () => {
    const mail = renderDownloadNoticeEmail(ctx, { ...input, recipients: [] })
    expect(mail.html).toContain('link-only transfer')
  })

  it.each(LOCALES)('renders in %s', (language) => {
    const mail = renderDownloadNoticeEmail({ ...ctx, language }, input)
    expect(mail.subject.length).toBeGreaterThan(0)
    expect(mail.html).not.toMatch(/\{(count|sent|date|filename|subject)\}/)
  })
})
