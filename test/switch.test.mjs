import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { fixture, start } from './fixture.mjs'
import { ChannelUnavailable, connect, runWithMemory } from '../client.mjs'
const cases = JSON.parse(readFileSync(new URL('../docs/NiuMark_切换验收样例.json', import.meta.url)))
const task = cases.任务,
  title = '客户汇报方案'
const rejected = (promise, status) => assert.rejects(promise, (e) => e.status === status)
function scenario(id, fn) {
  test(id + ' ' + cases.场景.find((s) => s.id === id).名称, async (t) => {
    const db = await fixture(t),
      route = await db.grant()
    const agent = connect(db.base, route)
    const loads = async () =>
      (await db.owner('audit.list'))
        .filter((e) => e.event === 'memory.bootstrap')
        .reverse()
        .map((r) => [r.grantId, r.detail.items.length])
    const invoke = (r = route, options) =>
      runWithMemory(db.base, Array.isArray(r) ? r : [r], task, options)
    await fn({ ...db, route, agent, loads, invoke })
  })
}
scenario('M01', async ({ route, invoke, loads }) => {
  assert.deepEqual(await loads(), [])
  route.invoke = async (p) => {
    assert.deepEqual(await loads(), [[route.id, 0]])
    assert.equal(p.messages.at(-1).content, task)
    assert.equal(p.model, route.model)
    assert.ok(!JSON.stringify(p).includes(route.secret))
    return JSON.parse(p.messages[1].content).memory
  }
  assert.deepEqual(await invoke(), [])
})
scenario('M02', async ({ owner, agent, grant, invoke }) => {
  const p = await agent('memory.propose', {
    title,
    kind: 'project',
    content: '控制在一页。优先展示结论和待决策事项。',
  })
  await owner('memory.confirm', p)
  await agent('handoff.save', { title, content: '已经完成架构分析，下一步补充风险及验收指标。' })
  const result = await invoke(await grant({ agent: 'Codex', model: 'GPT', channel: '内网' }))
  assert.equal(result.length, 2)
  for (const term of ['一页', '结论', '待决策事项', '完成架构分析', '风险', '验收指标'])
    assert.ok(JSON.stringify(result).includes(term))
})
scenario('M03', async ({ create, grant, route, owner, invoke, loads }) => {
  const { id, version } = await create('初稿')
  assert.equal((await invoke())[0].content, '初稿')
  await owner('memory.update', { id, version, content: '定稿' })
  const next = await grant({ model: '另一模型' })
  assert.equal((await invoke(next))[0].content, '定稿')
  assert.deepEqual(await loads(), [
    [route.id, 1],
    [next.id, 1],
  ])
})
scenario('M04', async ({ create, grant, base, owner, invoke }) => {
  const hidden = await create('内部绝密'),
    visible = await create('可对外展示', { visibility: 'external' })
  const route = await grant({ trust: 'external', channel: '外部' }),
    call = connect(base, route)
  assert.equal((await invoke()).length, 2)
  const expected = await invoke(route)
  assert.deepEqual(
    expected.map((r) => r.id),
    [visible.id]
  )
  assert.deepEqual((await owner('memory.preview', { grantId: route.id, query: task })).items, expected)
  assert.deepEqual(
    (await call('memory.search')).map((i) => i.id),
    [visible.id]
  )
  assert.equal((await call('memory.get', { id: visible.id })).content, '可对外展示')
  await rejected(call('memory.get', { id: hidden.id }), 404)
})
scenario('M05', async ({ owner, agent, create, invoke, route, grant, base }) => {
  const projectId = (await owner('project.create', { name: '客户乙' })).id
  const secret = await create('客户乙数据', { projectId })
  await create('客户甲数据')
  assert.deepEqual(
    (await invoke()).map((i) => i.content),
    ['客户甲数据']
  )
  await rejected(agent('memory.get', { id: secret.id }), 404)
  await rejected(connect(base, { ...route, projectId })('memory.search'), 403)
  await assert.rejects(invoke([route, await grant({ projectId })]), /不可跨项目/)
})
scenario('M06', async ({ dir, projectId, create }) => {
  const row = await create('私有内容')
  const another = await start(null, dir, 'serve', '用户乙')
  try {
    const p = await another.call('project.create', { name: '客户甲' })
    assert.deepEqual(
      (await another.call('workspace.list')).projects.map((p) => p.id),
      [p.id]
    )
    for (const op of [
      'memory.search',
      'grant.create',
      'project.export',
      'memory.restore',
      'memory.history',
    ])
      await rejected(another.call(op, { projectId, id: row.id }), 403)
  } finally {
    await another.close()
  }
})
scenario('M07', async ({ route, invoke, loads }) => {
  for (const field of ['agent', 'model', 'channel'])
    await rejected(invoke({ ...route, [field]: '伪造', invoke: () => assert.fail('越权调用') }), 403)
  assert.equal((await loads()).length, 0)
})
scenario('M08', async ({ create, invoke, owner, route, agent, loads }) => {
  const { id } = await create('不应在撤权后出现')
  await invoke()
  await owner('grant.revoke', { id: route.id })
  await rejected(invoke(), 401)
  for (const op of ['memory.search', 'memory.get', 'memory.propose', 'handoff.save'])
    await rejected(agent(op, { id }), 401)
  assert.equal((await loads()).length, 1)
})
scenario('M09', async ({ grant, invoke }) => {
  const short = await grant({ expiresAt: new Date(Date.now() + 1000).toISOString() })
  await invoke(short)
  await delay(1020)
  await rejected(invoke(short), 401)
  assert.deepEqual(await invoke(), [])
})
scenario('M10', async ({ agent, owner, invoke }) => {
  const p = await agent('memory.propose', { title, kind: 'experience', content: '待核对' })
  await rejected(agent('memory.confirm', p), 403)
  await rejected(agent('memory.get', p), 404)
  assert.deepEqual(await invoke(), [])
  assert.equal((await owner('memory.get', p)).state, 'pending')
  await owner('memory.confirm', p)
  assert.equal((await agent('memory.search', { query: '核对' }))[0].content, '待核对')
  assert.equal((await invoke())[0].id, p.id)
})
scenario('M11', async ({ grant, base }) => {
  const read = connect(base, await grant({ access: 'read' }))
  for (const op of [
    'memory.propose',
    'memory.confirm',
    'memory.update',
    'memory.forget',
    'handoff.save',
    'memory.history',
    'project.export',
    'grant.list',
    'grant.create',
    'project.restore',
    'workspace.list',
  ])
    await rejected(read(op), 403)
})
scenario('M12', async ({ create, owner, grant, invoke }) => {
  const { id, version } = await create('初版', { visibility: 'external' })
  await owner('memory.update', { id, version, visibility: 'internal', content: '修订' })
  await rejected(owner('memory.update', { id, version, content: '旧副本' }), 409)
  const saved = await owner('memory.restore', { id, version: 2, targetVersion: 1 })
  assert.equal(saved.content, '初版')
  assert.equal(saved.version, 3)
  assert.equal((await owner('memory.history', { id })).length, 3)
  assert.deepEqual(await invoke(await grant({ trust: 'external' })), [])
})
scenario('M13', async ({ agent, create, invoke, owner }) => {
  const entry = await create('短效', { expiresAt: new Date(Date.now() + 1700).toISOString() })
  const first = await agent('handoff.save', { title, content: '尚未完成' })
  const last = await agent('handoff.save', { title, content: '已完成' })
  assert.ok(Math.abs(Date.parse(last.expiresAt) - Date.now() - 7 * 86400000) < 5000)
  assert.deepEqual(
    (await invoke()).map((i) => i.content),
    ['已完成', '短效']
  )
  await rejected(agent('memory.get', first), 404)
  await delay(1750)
  await rejected(agent('memory.get', entry), 404)
  assert.equal((await invoke()).length, 1)
  await owner('memory.update', {
    id: last.id,
    version: 1,
    expiresAt: new Date(Date.now() + 300).toISOString(),
  })
  await delay(330)
  assert.deepEqual(await invoke(), [])
  assert.deepEqual(await agent('memory.search'), [])
})
scenario('M14', async ({ owner, create, invoke, agent }) => {
  const { id, version } = await create('原文')
  await owner('memory.update', { id, version, content: '修改' })
  await owner('memory.forget', { id, version: 2 })
  await rejected(agent('memory.get', { id }), 404)
  await rejected(owner('memory.history', { id }), 404)
  assert.deepEqual(await invoke(), [])
  assert.deepEqual((await owner('project.export', { format: 'json' })).records, [])
})
scenario('M15', async ({ route, grant, create, invoke, loads }) => {
  await create('内部')
  await create('可公开', { visibility: 'external' })
  route.invoke = (p) => {
    assert.equal(JSON.parse(p.messages[1].content).memory.length, 2)
    throw new ChannelUnavailable()
  }
  const fallback = await grant({ trust: 'external', channel: '外部' })
  assert.deepEqual(
    (await invoke([route, fallback])).map((i) => i.content),
    ['可公开']
  )
  assert.deepEqual(await loads(), [
    [route.id, 2],
    [fallback.id, 1],
  ])
})
scenario('M16', async ({ route, grant, invoke, loads }) => {
  let calls = 0
  route.invoke = () => {
    calls++
    throw new ChannelUnavailable()
  }
  const fallback = { ...(await grant()), secret: 'invalid', invoke: () => calls++ }
  await rejected(invoke([route, fallback]), 401)
  await assert.rejects(runWithMemory('http://127.0.0.1:1', [route], task))
  assert.equal(calls, 1)
  assert.equal((await loads()).length, 1)
})
scenario('M17', async ({ agent, create, invoke }) => {
  await create('关键决策'.repeat(100))
  await agent('handoff.save', { title, content: '下一步'.repeat(50) })
  for (let i = 0; i < 12; i++) await create('客户例行周会', { title: '例会' + i })
  const matches = await invoke(undefined, { limit: 3, maxChars: 60 })
  assert.equal(matches.length, 2)
  assert.ok(matches.every((i) => i.truncated && i.title === title))
  assert.equal(matches.map((i) => i.content).join('').length, 60)
  assert.equal((await invoke(undefined, { limit: 1 })).length, 1)
})
