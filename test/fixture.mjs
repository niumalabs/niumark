import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
export const binary = process.env.NIUMARK_TEST_BIN || resolve('target/release/niumark')
export function privateRoot() {
  const root = mkdtempSync(join(tmpdir(), 'nm-acceptance-'))
  const env = {
    ...process.env,
    NIUMARK_DATA: root,
    NIUMARK_PASSPHRASE: randomUUID(),
    NIUMARK_USER: '用户甲',
    NIUMARK_LEGACY: '',
    NIUMARK_PORT: '0',
  }
  return { root, env, remove: () => rmSync(root, { recursive: true, force: true }) }
}
export async function start(t, dir = privateRoot(), mode = 'serve', user = '用户甲') {
  const env = { ...dir.env, NIUMARK_USER: user }
  const proc = spawn(binary, [mode], { env, stdio: ['pipe', 'pipe', 'inherit'] })
  const closed = once(proc, 'exit')
  let url
  for await (const line of createInterface({ input: proc.stdout })) {
    if (line.startsWith('http://127.0.0.1:')) {
      url = new URL(line)
      break
    }
  }
  async function close() {
    if (proc.exitCode === null) proc.kill()
    await closed
  }
  if (!url) {
    await close()
    throw new Error('未能启动 Rust 工作区')
  }
  if (t)
    t.after(async () => {
      await close()
      if (user === '用户甲') dir.remove()
    })
  const base = url.origin,
    key = url.hash.slice(1)
  const call = async (method, p = {}, token = key) => {
    const response = await fetch(base + '/v1/' + method, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(p),
    })
    const result = await response.json()
    if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status })
    return result
  }
  return { pid: proc.pid, dir, env, url: url.href, base, key, call, close }
}
export async function fixture(t) {
  const db = await start(t)
  const projectId = (await db.call('project.create', { name: '客户甲' })).id
  const owner = (op, p) => db.call(op, { projectId, ...p })
  const create = (content, p) =>
    owner('memory.create', { kind: 'project', title: '客户汇报方案', content, ...p })
  const grant = async (p) => {
    const binding = {
      projectId,
      agent: '示例助手',
      model: '模型甲',
      channel: '企业专线',
      trust: 'internal',
      access: 'contribute',
      ...p,
    }
    return {
      ...binding,
      ...(await owner('grant.create', binding)),
      invoke: ({ messages }) => JSON.parse(messages[1].content).memory,
    }
  }
  return { ...db, projectId, owner, create, grant }
}
