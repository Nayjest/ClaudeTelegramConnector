// The shipped server is dist/server.mjs, run with plain `node` and no node_modules,
// as Claude Desktop and Cowork do. Check it starts that way and offers every tool.

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'

const dir = mkdtempSync(join(tmpdir(), 'tg-bundle-'))
// maxRetries: on Windows a just-killed server can briefly keep its SQLite files open.
after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }))

describe('bundled server', { timeout: 30_000 }, () => {
  it('starts from a folder without node_modules and lists its tools', async () => {
    mkdirSync(join(dir, 'dist'))
    copyFileSync('dist/server.mjs', join(dir, 'dist', 'server.mjs'))
    const proc = spawn(process.execPath, ['dist/server.mjs'], {
      cwd: dir,
      // No host session id: the pane channel has its own tests (pane-channel.spec.ts).
      env: { ...process.env, TG_DATA_DIR: join(dir, 'data'), NODE_NO_WARNINGS: '1', CLAUDE_CODE_HOST_SESSION_ID: '' },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let stderr = ''
    proc.stderr.on('data', (d: Buffer) => (stderr += d))
    let buf = ''
    const replies = new Map<number, (m: { result?: { tools?: unknown[] } }) => void>()
    proc.stdout.on('data', (d: Buffer) => {
      buf += d
      for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
        const msg = JSON.parse(buf.slice(0, i))
        buf = buf.slice(i + 1)
        replies.get(msg.id)?.(msg)
      }
    })
    const rpc = (id: number, method: string, params: unknown) =>
      new Promise<{ result?: { tools?: unknown[] } }>((resolve) => {
        replies.set(id, resolve)
        proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
      })
    try {
      await rpc(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'bundle-test', version: '1' } })
      proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`)
      const list = await rpc(2, 'tools/list', {})
      assert.equal(list.result?.tools?.length, 35, stderr)
    } finally {
      // Wait for the exit: Windows keeps a live process's folder from being deleted.
      const exited = new Promise((resolve) => proc.once('exit', resolve))
      proc.kill()
      await exited
    }
  })
})
