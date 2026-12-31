import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { binary } from './fixture.mjs'

test('独立启动正式版和演示版，演示数据不写入正式库', { timeout: 12000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'niumark-start-'))
  t.after(() => rmSync(dir, { force: true, recursive: true }))
  for (const demo of [true, false]) {
    const proc = spawn(binary, [demo ? 'demo' : 'serve'], {
      env: {
        ...process.env,
        NIUMARK_DATA: dir,
        NIUMARK_LEGACY: '',
        NIUMARK_PASSPHRASE: 'isolated-test-only',
        NIUMARK_PORT: '0',
        NIUMARK_USER: '启动测试',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const closed = once(proc, 'exit')
    try {
      let output = '',
        url
      for await (const chunk of proc.stdout) {
        output += chunk
        const link = output.match(/http:\/\/127\.0\.0\.1:\d+\/#owner_[a-zA-Z0-9_-]{43}/)?.[0]
        if (link) {
          url = new URL(link)
          break
        }
      }
      assert.ok(url)
      const res = await fetch(url.origin + '/v1/workspace.list', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + url.hash.slice(1),
          'Content-Type': 'application/json',
        },
        body: '{}',
      })
      const data = await res.json()
      assert.equal(data.demo, demo)
      assert.equal(data.projects.length, demo ? 3 : 0)
      assert.equal(existsSync(join(dir, 'niumark.sqlite')), !demo)
    } finally {
      proc.kill('SIGTERM')
      const [code] = await closed
      assert.equal(code, 0)
    }
  }
})
