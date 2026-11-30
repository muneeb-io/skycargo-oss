// ============================================================
// Minimal FTP client (RFC 959, passive mode) · used by the SSIM
// "upload via ftp://" ingest option. Dependency-free (node:net).
//
// Supported: ftp://[user[:pass]@]host[:port]/path/to/file.ssim
//            anonymous login when no credentials are given
// Not supported: ftps:// (explicit TLS) · rejected with a clear message.
//
// Security notes (pentest-hardened):
//  - scheme must be ftp (no file:/http: downgrade tricks)
//  - data connection always dials the CONTROL host (ignores the IP
//    inside the PASV reply · classic FTP bounce / NAT theft guard)
//  - reply/status codes are validated; 4xx/5xx abort with the server text
//  - credentials never appear in thrown error messages
//  - hard size cap + total timeout
// ============================================================
import net from 'node:net'
import { resolvePublicHost } from './ssrf-guard'

export interface FtpFetchResult {
  filename: string
  content: string
  sizeBytes: number
  host: string
  path: string
}

export const FTP_MAX_BYTES = 20 * 1024 * 1024 // 20 MB · SSIM season files are ~500 KB
const FTP_TIMEOUT_MS = 25_000

export class FtpError extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}

/** Strip credentials from an ftp URL for safe display/logging. */
export function sanitizeFtpUrl(raw: string): string {
  try {
    const u = new URL(raw)
    return `ftp://${u.hostname}${u.port ? `:${u.port}` : ''}${u.pathname}`
  } catch {
    return '(unparseable ftp url)'
  }
}

interface ParsedFtpUrl {
  host: string
  port: number
  user: string
  password: string
  remotePath: string
}

function parseFtpUrl(raw: string): ParsedFtpUrl {
  const trimmed = raw.trim()
  if (/^ftps?:\/\//i.test(trimmed) && /^ftps:/i.test(trimmed)) {
    throw new FtpError('FTPS is not supported · use ftp:// or upload the file directly', 422)
  }
  if (!/^ftp:\/\//i.test(trimmed)) {
    throw new FtpError('Only ftp:// URLs are supported for server-side fetch', 422)
  }
  let u: URL
  try {
    u = new URL(trimmed)
  } catch {
    throw new FtpError(`Invalid ftp URL: ${sanitizeFtpUrl(trimmed)}`, 422)
  }
  if (!u.hostname) throw new FtpError('ftp URL is missing the host name', 422)
  const port = u.port ? Number(u.port) : 21
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new FtpError('ftp URL port out of range', 422)
  }
  let remotePath = decodeURIComponent(u.pathname + (u.search || ''))
  if (remotePath.startsWith('/')) remotePath = remotePath.slice(1) // relative to login dir
  if (!remotePath) throw new FtpError('ftp URL is missing the file path', 422)
  const user = u.username ? decodeURIComponent(u.username) : 'anonymous'
  const password = u.password ? decodeURIComponent(u.password) : 'acms@ssim-import'
  return { host: u.hostname, port, user, password, remotePath }
}

/** A buffered control-connection reader that resolves complete replies. */
class ControlChannel {
  private socket: net.Socket
  private buffer = ''
  private waiters: Array<{ test: (buf: string) => number | null; resolve: (chunk: string) => void; reject: (e: Error) => void }> = []
  private dead = false

  constructor(socket: net.Socket) {
    this.socket = socket
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => {
      this.buffer += chunk
      this.pump()
    })
    socket.on('error', (e) => this.fail(e))
    socket.on('close', () => {
      this.dead = true
      this.fail(new FtpError('FTP control connection closed unexpectedly', 502))
    })
  }

  /** A reply is complete when a line matches `ddd ` (single) or the
   * terminating line of a `ddd-` multiline block. Returns consumed length. */
  private static replyEnd(buf: string): number | null {
    let idx = 0
    for (;;) {
      const nl = buf.indexOf('\n', idx)
      if (nl === -1) return null
      const line = buf.slice(idx, nl)
      if (/^\d{3} /.test(line) || /^\d{3}$/.test(line)) return nl + 1
      idx = nl + 1
    }
  }

  private pump() {
    while (this.waiters.length > 0) {
      const w = this.waiters[0]
      const end = w.test(this.buffer)
      if (end === null) return
      this.waiters.shift()
      const chunk = this.buffer.slice(0, end)
      this.buffer = this.buffer.slice(end)
      w.resolve(chunk)
    }
  }

  private fail(e: Error) {
    while (this.waiters.length > 0) this.waiters.shift()?.reject(e)
  }

  readReply(timeoutMs: number): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      if (this.dead) return reject(new FtpError('FTP control connection closed', 502))
      const end = ControlChannel.replyEnd(this.buffer)
      if (end !== null) {
        const chunk = this.buffer.slice(0, end)
        this.buffer = this.buffer.slice(end)
        return resolve(chunk)
      }
      const timer = setTimeout(() => {
        const i = this.waiters.findIndex((w) => w.resolve === wrappedResolve)
        if (i >= 0) this.waiters.splice(i, 1)
        reject(new FtpError('FTP timeout waiting for server reply', 504))
      }, timeoutMs)
      const wrappedResolve = (chunk: string) => {
        clearTimeout(timer)
        resolve(chunk)
      }
      this.waiters.push({ test: ControlChannel.replyEnd, resolve: wrappedResolve, reject })
    })
  }

  async command(cmd: string, timeoutMs = FTP_TIMEOUT_MS): Promise<string> {
    this.socket.write(`${cmd}\r\n`)
    return this.readReply(timeoutMs)
  }

  raw(text: string) {
    this.socket.write(text)
  }

  destroy() {
    this.dead = true
    this.socket.destroy()
  }
}

function codeOf(reply: string): number {
  const m = reply.match(/^(\d{3})/)
  return m ? Number(m[1]) : 0
}

function expectCode(reply: string, ok: number[], what: string): number {
  const code = codeOf(reply)
  if (!ok.includes(code)) {
    throw new FtpError(`FTP ${what} failed: ${reply.trim().replace(/\r?\n/g, ' | ').slice(0, 200)}`, code >= 500 ? 400 : 502)
  }
  return code
}

/** Download a file over FTP (passive mode, binary transfer).
 * SSRF-hardened: the caller-supplied host is resolved once and validated
 * against private/reserved ranges; both control and data sockets dial the
 * validated IP (no second DNS lookup => no rebinding window). */
export async function ftpFetch(rawUrl: string, opts?: { timeoutMs?: number; maxBytes?: number }): Promise<FtpFetchResult> {
  const timeoutMs = opts?.timeoutMs ?? FTP_TIMEOUT_MS
  const maxBytes = opts?.maxBytes ?? FTP_MAX_BYTES
  const parsed = parseFtpUrl(rawUrl) // throws FtpError for non-ftp schemes
  // SECURITY (SSRF): resolve + validate BEFORE any socket exists. Staff-only
  // endpoint, but a stolen staff session must not become an internal-network
  // port scanner. SsrfError carries 403 and a safe message.
  const dialHost = await resolvePublicHost(parsed.host)
  const deadline = Date.now() + timeoutMs

  return new Promise<FtpFetchResult>((resolve, reject) => {
    const fail = (e: unknown) => {
      control?.destroy()
      dataSocket?.destroy()
      const msg = e instanceof Error ? e.message : 'FTP fetch failed'
      reject(e instanceof FtpError ? e : new FtpError(msg, 502))
    }
    const left = () => deadline - Date.now()

    let control: ControlChannel | null = null
    let dataSocket: net.Socket | null = null
    let settled = false
    const ok = (res: FtpFetchResult) => {
      if (settled) return
      settled = true
      control?.destroy()
      resolve(res)
    }

    // dial the VALIDATED IP, not the hostname again (anti-rebinding)
    const socket = net.connect({ host: dialHost, port: parsed.port })
    socket.setTimeout(timeoutMs)
    socket.on('timeout', () => fail(new FtpError(`FTP connection to ${parsed.host}:${parsed.port} timed out`, 504)))
    socket.on('error', (e) => fail(new FtpError(`FTP connection failed: ${e.message}`, 502)))

    const control_ = new ControlChannel(socket)
    control = control_

    const run = async () => {
      // greeting
      expectCode(await control_.readReply(Math.max(1, left())), [220], 'greeting')
      const userReply = await control_.command(`USER ${parsed.user}`, left())
      expectCode(userReply, [230, 331], 'USER')
      if (codeOf(userReply) === 331) {
        expectCode(await control_.command(`PASS ${parsed.password}`, left()), [230, 202], 'PASS')
      }
      expectCode(await control_.command('TYPE I', left()), [200], 'TYPE I')
      const pasv = await control_.command('PASV', left())
      expectCode(pasv, [227], 'PASV')
      const m = pasv.match(/(\d+),(\d+),(\d+),(\d+),(\d+),(\d+)/)
      if (!m) throw new FtpError('FTP PASV reply unparsable', 502)
      const dataPort = Number(m[5]) * 256 + Number(m[6])
      if (dataPort < 1 || dataPort > 65535) throw new FtpError('FTP PASV port out of range', 502)
      // SECURITY: dial the validated control IP, ignore the IP in the PASV reply
      dataSocket = net.connect({ host: dialHost, port: dataPort })
      dataSocket.setTimeout(timeoutMs)
      dataSocket.on('timeout', () => fail(new FtpError('FTP data connection timed out', 504)))
      dataSocket.on('error', (e) => fail(new FtpError(`FTP data connection failed: ${e.message}`, 502)))

      // RETR while the data connection is being established
      const retrReply = await control_.command(`RETR ${parsed.remotePath}`, left())
      expectCode(retrReply, [125, 150], 'RETR (file may not exist on the server)')

      const chunks: Buffer[] = []
      let total = 0
      await new Promise<void>((res, rej) => {
        dataSocket!.on('data', (c: Buffer) => {
          total += c.length
          if (total > maxBytes) {
            rej(new FtpError(`FTP file exceeds the ${Math.round(maxBytes / 1024 / 1024)} MB limit`, 413))
            dataSocket?.destroy()
            return
          }
          chunks.push(c)
        })
        dataSocket!.on('end', () => res())
        dataSocket!.on('close', () => res())
      })
      // drain the transfer-completion reply
      expectCode(await control_.readReply(left()), [226, 250], 'transfer completion')
      control_.raw('QUIT\r\n')

      const buf = Buffer.concat(chunks)
      const content = buf.toString('utf8').replace(/^\uFEFF/, '') // strip BOM
      const filename = parsed.remotePath.split('/').pop() || 'ssim.txt'
      ok({ filename, content, sizeBytes: buf.length, host: parsed.host, path: parsed.remotePath })
    }

    run().catch(fail)
  })
}
