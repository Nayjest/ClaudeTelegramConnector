// The mod's own channel to this server, beside MCP.
//
// The login pane (hooks/login-pane.tsx) calls `login_pane` and `logout` for the
// person's clicks and typing. Through MCP those calls are tool calls, and the
// Claude desktop app has auto mode's classifier review its MCP tools' calls
// even when the plugin approves them; the classifier only reviews calls the
// model made, so it refuses every call the pane makes. The /telegram-settings pane and
// the status band use this channel alone: settings are saved here and not by
// any MCP tool, which Claude could call itself where no mod stands in front.
//
// So this server also listens on 127.0.0.1 and leaves the port and a random
// token in <data folder>/pane/<id>.json, readable by this OS user only. Where
// the session runs under a host that names it (the desktop app sets
// CLAUDE_CODE_HOST_SESSION_ID for the engine and its MCP servers alike), <id>
// is that id and the mod finds the file by it. Elsewhere <id> is `pid-<pid>`
// and the mod asks the server where it is (`login_pane` with action `channel`).
// Where the mod can't reach the channel, the login pane falls back to calling
// the tools, which a plugin may approve there.

import { randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'

const MAX_BODY = 16_384

/** What a step answers: the tool's result text, as the MCP tool would have returned it. */
export interface PaneReply {
  isError: boolean
  text: string
}

export type PaneHandler = (path: string, body: Record<string, unknown>) => Promise<PaneReply | null>

/** The id the host gave this session, when it gave one this channel can use as a file name. */
export function hostSessionId(env: NodeJS.ProcessEnv = process.env): string | null {
  const id = env.CLAUDE_CODE_HOST_SESSION_ID
  return id && /^[A-Za-z0-9_-]{1,128}$/.test(id) ? id : null
}

export class PaneChannel {
  readonly #token = randomBytes(32).toString('base64url')
  readonly #file: string
  readonly #handle: PaneHandler
  #server: Server | null = null
  #host = ''

  constructor(dataDir: string, sessionId: string, handle: PaneHandler) {
    this.#file = join(dataDir, 'pane', `${sessionId}.json`)
    this.#handle = handle
  }

  get file(): string {
    return this.#file
  }

  async start(): Promise<void> {
    const server = createServer((req, res) => void this.#serve(req, res))
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => resolve())
    })
    server.unref()
    this.#server = server
    const { port } = server.address() as AddressInfo
    this.#host = `127.0.0.1:${port}`
    mkdirSync(join(this.#file, '..'), { recursive: true, mode: 0o700 })
    sweepStale(join(this.#file, '..'))
    writeFileSync(this.#file, JSON.stringify({ port, token: this.#token, pid: process.pid }), { mode: 0o600 })
  }

  /** Stops listening and removes the file, unless a newer server of the same session has replaced it. */
  stop(): void {
    this.#server?.close()
    this.#server = null
    try {
      if ((JSON.parse(readFileSync(this.#file, 'utf8')) as { token?: string }).token === this.#token) rmSync(this.#file, { force: true })
    } catch {
      // Already gone, or unreadable: nothing of ours to remove.
    }
  }

  async #serve(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // Only this user's own processes can read the token. The host check stops DNS rebinding, and a
    // browser page always sends Origin on a POST, which no caller of this channel does.
    if (req.headers.host !== this.#host) return json(res, 421, { error: 'Wrong host' })
    if (req.headers.origin !== undefined) return json(res, 403, { error: 'Not for browsers' })
    if (req.method !== 'POST') return json(res, 405, { error: 'POST only' })
    if (!safeEqual(req.headers.authorization ?? '', `Bearer ${this.#token}`)) return json(res, 401, { error: 'Wrong token' })
    if (!(req.headers['content-type'] ?? '').startsWith('application/json')) return json(res, 415, { error: 'JSON only' })
    let body: Record<string, unknown>
    try {
      body = await readJson(req)
    } catch (e) {
      return json(res, 400, { error: e instanceof Error ? e.message : 'Bad request' })
    }
    const reply = await this.#handle(req.url ?? '', body).catch((e: unknown) => ({ isError: true, text: e instanceof Error ? e.message : String(e) }))
    if (!reply) return json(res, 404, { error: 'Unknown path' })
    json(res, 200, reply)
  }
}

/** Removes the files of pid-named channels whose server is gone (it died without stop()). */
function sweepStale(dir: string): void {
  for (const name of readdirSync(dir)) {
    const pid = /^pid-(\d+)\.json$/.exec(name)?.[1]
    if (!pid || Number(pid) === process.pid) continue
    try {
      process.kill(Number(pid), 0)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ESRCH') rmSync(join(dir, name), { force: true })
    }
  }
}

function json(res: ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(data))
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  return ab.length === bb.length && timingSafeEqual(ab, bb)
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let size = 0
  const chunks: Buffer[] = []
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > MAX_BODY) throw new Error('Body too large')
    chunks.push(chunk)
  }
  const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Expected a JSON object')
  return parsed as Record<string, unknown>
}
