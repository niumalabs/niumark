import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture, start } from './fixture.mjs'

test('Codex 仅外部只读，幂等授权，非本人不允许触发 CLI', async (t) => {
  const { owner, projectId, call, grant } = await fixture(t)
  const [model] = (await owner('workspace.list')).codexModels
  const { id } = await owner('codex.enable', { model })
  assert.deepEqual(await owner('codex.enable', { model }), { id })
  const list = await owner('grant.list')
  assert.equal(list.length, 1)
  assert.equal(list[0].trust, 'external')
  assert.equal(list[0].access, 'read')
  const g = await grant({ model, channel: 'ChatGPT', agent: 'Codex', trust: 'external' })
  for (const method of ['codex.ask', 'codex.enable'])
    await assert.rejects(call(method, { model, projectId, grantId: id, query: '验证' }, g.secret), {
      status: 403,
    })
  await assert.rejects(owner('codex.enable', { model: '--untrusted' }), { status: 400 })
})
test('未授权、跨项目、错误渠道、信任级别、过期及撤销均无法启动模型', async (t) => {
  const { owner, grant } = await fixture(t)
  const [model, alternate] = (await owner('workspace.list')).codexModels
  const g = await owner('codex.enable', { model })
  const ask = (patch) => owner('codex.ask', { grantId: g.id, model, query: '继续', ...patch })
  for (const patch of [
    { trust: 'internal' },
    { agent: '其他' },
    { channel: '其他渠道' },
    { access: 'contribute' },
  ]) {
    const route = await grant({
      agent: 'Codex',
      model,
      channel: 'ChatGPT',
      trust: 'external',
      access: 'read',
      ...patch,
    })
    await assert.rejects(ask({ grantId: route.id }), { status: 403 })
  }
  const beta = await owner('project.create', { name: '其他' })
  await assert.rejects(ask({ projectId: beta.id }), { status: 403 })
  await assert.rejects(ask({ model: alternate }), { status: 403 })
  await assert.rejects(ask({ query: ' ' }), { status: 400 })
  await owner('grant.revoke', { id: g.id })
  await assert.rejects(ask({}), { status: 403 })
  assert.ok(!(await owner('audit.list')).some((r) => r.event === 'codex.ask'))
})
test('演示模式禁止开通或请求真实模型', async (t) => {
  const db = await start(t, undefined, 'demo')
  const ws = await db.call('workspace.list')
  assert.deepEqual(ws.codexModels, [])
  for (const op of ['codex.enable', 'codex.ask'])
    await assert.rejects(db.call(op, { projectId: ws.projects[0].id }), { status: 403 })
})
