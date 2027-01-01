import type { ResultSetHeader, RowDataPacket } from 'mysql2'
import type { Pool } from 'mysql2/promise'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { getCookie, setCookie, type H3Event } from 'h3'
import { setupDatabase } from '../../app/lib/databaseSetup'
import { sendEmail } from '../../app/lib/sendEmail'
import { resolveSession, secureCookiesFor } from './auth'
import { emailContext, renderDownloadNoticeEmail } from './emailTemplates'
import { logger } from './logger'
import { isDownloadToken } from './validation'
import { isExpired, loadTransferFiles, loadTransferRecipients, type TransferFile } from './transfers'

// Shared resolution for the public download routes.
//
// Every one of them — the metadata endpoint, single-file download and the zip —
// has to make exactly the same three checks, and a mismatch between them would be
// the kind of bug where one route keeps serving files the others consider
// expired. So the checks live here once.

export type DownloadResolution
  = | { ok: true, transfer: RowDataPacket, files: TransferFile[] }
    | { ok: false, status: number, error: string }

/**
 * Resolve a download token to a live transfer.
 *
 * An expired, draft or unknown token all return the same 404. Distinguishing
 * them would tell whoever is holding an old link whether it ever existed, and
 * "this expired two days ago" is not information a stranger is owed.
 */
export async function resolveDownload(token: unknown): Promise<DownloadResolution> {
  if (!isDownloadToken(token)) {
    return { ok: false, status: 404, error: 'NOT_FOUND' }
  }

  const db = setupDatabase()
  const [transfers] = await db.execute<RowDataPacket[]>(
    'SELECT * FROM `transfers` WHERE `token` = ? AND `status` = \'sent\'',
    [token]
  )
  const transfer = transfers[0]

  if (!transfer) {
    return { ok: false, status: 404, error: 'NOT_FOUND' }
  }

  // The scheduled sweep deletes expired transfers, but this check is what makes
  // expiry exact: between two sweeps a transfer is already unreachable, so the
  // guarantee doesn't depend on how often the task runs.
  if (isExpired({ expiresAt: transfer.expiresAt })) {
    return { ok: false, status: 404, error: 'NOT_FOUND' }
  }

  const files = await loadTransferFiles(db, transfer.id)

  // Every file downloaded as often as the sender allowed: the transfer is used
  // up, and answers like an expired one. The sweep deletes it a day later.
  if (isUsedUp(transfer, files)) {
    return { ok: false, status: 404, error: 'NOT_FOUND' }
  }

  return { ok: true, transfer, files }
}

// --- Download limits ---------------------------------------------------------
//
// A limit is per file: each file may be fetched `maxDownloads` times, on its own
// or inside the zip. Per transfer would make "once" mean one click on whichever
// file came first, and the rest of a fifty-photo transfer gone with it.

/** The transfer's limit, or null when there is none. */
export function downloadLimitOf(transfer: RowDataPacket): number | null {
  const limit = Number(transfer.maxDownloads)
  return Number.isInteger(limit) && limit > 0 ? limit : null
}

/** How many more downloads a file has, or null for no limit. */
export function remainingDownloads(transfer: RowDataPacket, file: TransferFile): number | null {
  const limit = downloadLimitOf(transfer)
  return limit === null ? null : Math.max(0, limit - file.downloadCount)
}

/** Whether a limited transfer has no downloads left in any of its files. */
export function isUsedUp(transfer: RowDataPacket, files: TransferFile[]): boolean {
  if (downloadLimitOf(transfer) === null || files.length === 0) return false
  return files.every(file => remainingDownloads(transfer, file) === 0)
}

/**
 * Take one download of a file from its allowance. False when it has none left.
 *
 * The check and the count are one statement, so two downloads started at the
 * same moment cannot both take the last one. A download that breaks off still
 * counts — there is no telling from here whether the bytes arrived — which is
 * why the composer suggests more than one where the files matter.
 */
export async function claimFileDownload(
  db: Pool,
  transfer: RowDataPacket,
  fileId: number
): Promise<boolean> {
  const limit = downloadLimitOf(transfer)
  const [result] = await db.execute<ResultSetHeader>(
    limit === null
      ? 'UPDATE `transfer_files` SET `downloadCount` = `downloadCount` + 1 WHERE `id` = ? AND `transfer` = ?'
      : 'UPDATE `transfer_files` SET `downloadCount` = `downloadCount` + 1 WHERE `id` = ? AND `transfer` = ? AND `downloadCount` < ?',
    limit === null ? [fileId, transfer.id] : [fileId, transfer.id, limit]
  )
  return result.affectedRows === 1
}

/**
 * Whether the person downloading is the one who sent the transfer, signed in.
 * Their own downloads — checking what went out — take nothing from the
 * recipients' allowance, are not counted, and send no notice.
 */
export async function isOwnDownload(event: H3Event, transfer: RowDataPacket): Promise<boolean> {
  if (!transfer.senderId) return false
  const session = await resolveSession(event).catch(() => null)
  return session?.status === 'ok' && session.user.id === transfer.senderId
}

/** Record that a transfer was downloaded. Best-effort; never blocks the stream. */
export async function recordDownload(transferId: number) {
  const db = setupDatabase()
  await db
    .execute(
      'UPDATE `transfers` SET `downloadCount` = `downloadCount` + 1, `lastDownloadAt` = CURRENT_TIMESTAMP WHERE `id` = ?',
      [transferId]
    )
    .catch(() => {})
}

/**
 * Tell the sender their files were downloaded — once, on the first download,
 * and only if they asked to be told.
 *
 * Whoever sets `downloadNotifiedAt` sends the mail, so several downloads
 * starting together send one. If the mail fails, the mark is taken back and the
 * next download tries again. Not awaited by the download routes: the recipient's
 * bytes never wait for the sender's mail.
 */
export async function noticeDownload(
  event: H3Event,
  transfer: RowDataPacket,
  files: TransferFile[],
  downloaded: { zip: true } | { zip: false, filename: string }
) {
  if (!Number(transfer.notifyOnDownload)) return
  const db = setupDatabase()

  try {
    const [claimed] = await db.execute<ResultSetHeader>(
      'UPDATE `transfers` SET `downloadNotifiedAt` = CURRENT_TIMESTAMP WHERE `id` = ? AND `notifyOnDownload` = 1 AND `downloadNotifiedAt` IS NULL',
      [transfer.id]
    )
    if (claimed.affectedRows !== 1) return
  } catch (error) {
    logger.error('Download notice could not be claimed', { transferId: transfer.id, error })
    return
  }

  try {
    const ctx = emailContext(event)
    const recipients = await loadTransferRecipients(db, transfer.id)
    const rendered = renderDownloadNoticeEmail(ctx, {
      subject: transfer.subject,
      recipients: recipients.map((r: RowDataPacket) => String(r.email)),
      files,
      downloaded,
      downloadUrl: `${ctx.appUrl}/d/${transfer.token}`,
      sentAt: transfer.sentAt ? new Date(transfer.sentAt) : new Date(),
      downloadedAt: new Date()
    })
    await sendEmail({ to: transfer.senderEmail, subject: rendered.subject, html: rendered.html })
  } catch (error) {
    logger.error('Download notice failed', { transferId: transfer.id, error })
    await db
      .execute('UPDATE `transfers` SET `downloadNotifiedAt` = NULL WHERE `id` = ?', [transfer.id])
      .catch(() => {})
  }
}

/**
 * Build a `Content-Disposition` value that survives non-ASCII filenames.
 *
 * Two forms are sent: a stripped ASCII fallback for old clients, and RFC 5987
 * `filename*` with the real UTF-8 name for everything current. Quotes and
 * backslashes are removed rather than escaped, since a filename containing them
 * is far more likely to be an injection attempt than a real name.
 */
// --- Password-protected transfers -------------------------------------------
//
// A protected transfer needs recipients to prove they know the password on every
// subsequent request, and those recipients have no account here — so a normal
// session is not available.
//
// Instead, unlocking sets a cookie holding an HMAC of the transfer's identity,
// keyed by the transfer's own bcrypt hash. That hash never leaves the server, so
// the value can't be forged, and no global signing secret has to be introduced
// and kept stable across deploys. It also means changing a transfer's password
// invalidates every existing unlock for free, because the key changed.

/** Cookie name for one transfer. Scoped per transfer so unlocks don't leak across them. */
function unlockCookieName(transferId: number): string {
  return `lt_unlock_${transferId}`
}

/** Path the unlock cookie is valid for — its own transfer's API routes only. */
function unlockCookiePath(token: string): string {
  return `/api/download/${token}`
}

function unlockValue(transfer: RowDataPacket): string {
  return createHmac('sha256', String(transfer.passwordHash))
    .update(`${transfer.id}:${transfer.token}`)
    .digest('hex')
}

/** Whether this request may see a protected transfer's contents. */
export function isUnlocked(event: H3Event, transfer: RowDataPacket): boolean {
  // Not protected at all — the token is the only credential.
  if (!transfer.passwordHash) return true

  const provided = getCookie(event, unlockCookieName(transfer.id))
  if (!provided) return false

  const expected = unlockValue(transfer)
  const a = Buffer.from(provided, 'utf8')
  const b = Buffer.from(expected, 'utf8')

  // Length is checked first because timingSafeEqual throws on a mismatch; the
  // lengths are fixed by the digest, so this leaks nothing.
  return a.length === b.length && timingSafeEqual(a, b)
}

/** Grant this browser access to a protected transfer. */
export function setUnlockCookie(event: H3Event, transfer: RowDataPacket) {
  setCookie(event, unlockCookieName(transfer.id), unlockValue(transfer), {
    httpOnly: true,
    secure: secureCookiesFor(event),
    sameSite: 'lax',
    // Long enough to browse a gallery and download everything without
    // re-entering the password, short enough that a shared computer doesn't stay
    // unlocked indefinitely.
    maxAge: 12 * 60 * 60,
    path: unlockCookiePath(String(transfer.token))
  })
}

export function contentDisposition(filename: string): string {
  const fallback = filename

    .replace(/[^\x20-\x7E]/g, '_')
    .replace(/["\\]/g, '')
    || 'download'

  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`
}
