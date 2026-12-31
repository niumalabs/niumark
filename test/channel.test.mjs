import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { fixture } from './fixture.mjs'
import { ask } from '../examples/ask.mjs'
import { connect } from '../client.mjs'

test('两个独立 HTTP 模型替身收包，首轮顺序、最少披露、切换和撤销', async (t) => {
  const { base: baseURL, key, projectId, owner, grant } = await fixture(t)
  const seen = []
  const model = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    seen.push({
      body,
      url: req.url,
      auth: req.headers.authorization,
      loads: (await owner('audit.list')).filter((e) => e.event === 'memory.bootstrap').length,
    })
    res.end(JSON.stringify({ choices: [{ message: { content: '已接收' } }] }))
  })
  t.after(() => {
    model.close()
  })
  async function listen(server) {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    return 'http://127.0.0.1:' + server.address().port
  }
  const address = await listen(model)
  const a = await grant({ agent: '示例 A', model: '模型 A', channel: '渠道 A' }),
    b = await grant({ agent: 'Codex', model: '模型 B', channel: '渠道 B' })
  const request = (route, path, task) =>
    ask({ baseURL, route, endpoint: address + path, apiKey: 'model-only' }, task)
  assert.equal(await request(a, '/first', '确定客户汇报方案'), '已接收')
  const first = connect(baseURL, a)
  const title = '客户汇报方案'
  const p = await first('memory.propose', { kind: 'project', title, content: '限一页' })
  await owner('memory.confirm', p)
  await first('handoff.save', { title, content: '补充验收指标' })
  await first('memory.propose', { kind: 'experience', title, content: '未确认的想法' })
  assert.equal(await request(b, '/second', '继续昨天的客户汇报方案'), '已接收')
  await owner('grant.revoke', { id: b.id })
  await assert.rejects(request(b, '/second', '继续'), { status: 401 })
  assert.deepEqual(
    seen.map((s) => [s.url, s.loads, s.auth]),
    [
      ['/first', 1, 'Bearer model-only'],
      ['/second', 2, 'Bearer model-only'],
    ]
  )
  assert.deepEqual(Object.keys(JSON.parse(seen[1].body)).sort(), ['messages', 'model'])
  assert.match(seen[1].body, /限一页/)
  assert.match(seen[1].body, /补充验收指标/)
  for (const s of seen) {
    for (const privateData of [a.secret, b.secret, key, projectId, '未确认的想法'])
      assert.ok(!s.body.includes(privateData))
  }
})
