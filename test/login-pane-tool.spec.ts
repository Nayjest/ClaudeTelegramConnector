// The server side of the login pane: the internal `login_pane` tool and
// `login` with `pane: true`, over real MCP stdio against Telegram's test servers.

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'

const dirs: string[] = []
// maxRetries: on Windows a just-killed server can briefly keep its SQLite files open.
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })))

type Result = { result?: { content: { text: string }[]; isError?: boolean } }

async function withServer<T>(fn: (call: (name: string, args?: Record<string, unknown>) => Promise<any>) => Promise<T>): Promise<T> {
  const dataDir = mkdtempSync(join(tmpdir(), 'tg-pane-'))
  dirs.push(dataDir)
  const proc = spawn(process.execPath, ['src/server.ts'], {
    env: { ...process.env, TG_DATA_DIR: dataDir, TG_TEST_SERVERS: 'true', TG_NO_BROWSER: '1', NODE_NO_WARNINGS: '1' },
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  const pending = new Map<number, (m: Result) => void>()
  let buf = ''
  proc.stdout.on('data', (d: Buffer) => {
    buf += d
    for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
      const msg = JSON.parse(buf.slice(0, i))
      buf = buf.slice(i + 1)
      if (msg.id !== undefined) pending.get(msg.id)?.(msg)
    }
  })
  let id = 0
  const rpc = (method: string, params: unknown) =>
    new Promise<Result>((resolve) => {
      pending.set(++id, resolve)
      proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
    })
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = await rpc('tools/call', { name, arguments: args })
    return JSON.parse(res.result!.content[0]!.text)
  }
  try {
    await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'pane-test', version: '1' } })
    proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`)
    return await fn(call)
  } finally {
    proc.kill()
  }
}

describe('login pane tools', { timeout: 60_000 }, () => {
  it('serves a live QR code as SVG and as module rows, without any web page', async () => {
    await withServer(async (call) => {
      let state = await call('login_pane', { action: 'start' })
      assert.equal(state.stage, 'qr')
      for (let i = 0; i < 20 && !state.qr; i++) {
        await new Promise((r) => setTimeout(r, 500))
        state = await call('login_pane', { action: 'state' })
      }
      assert.match(state.qr.svg, /^<svg/)
      assert.ok(state.qr.rows.length >= 21, 'a QR code is at least 21 modules wide')
      assert.ok(state.qr.rows.every((row: string) => /^[01]+$/.test(row) && row.length === state.qr.rows.length))
      assert.equal(state.qrUrl, undefined, 'the raw login URL stays on the server')

      state = await call('login_pane', { action: 'use_phone' })
      assert.equal(state.stage, 'phone')
      state = await call('login_pane', { action: 'phone', value: 'not a number' })
      assert.equal(state.stage, 'phone')
      assert.match(state.error, /international format/)
    })
  })

  it('lets a pane-driven login call return as soon as the pane is closed', async () => {
    await withServer(async (call) => {
      await call('login_pane', { action: 'start' })
      const waiting = call('login', { pane: true })
      await new Promise((r) => setTimeout(r, 1000))
      await call('login_pane', { action: 'cancel' })
      const result = await waiting
      assert.equal(result.logged_in, false)
      assert.equal(result.cancelled, true)
    })
  })
})
